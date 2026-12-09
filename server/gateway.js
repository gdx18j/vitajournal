import { readFile } from 'node:fs/promises';
import { buildSchema, graphql, GraphQLError } from 'graphql';
import { listen, readJson, RequestError, sendJson, serviceClient } from './http.js';
import { sessionSeconds } from './auth.js';

const clientFiles = {
  '/': ['../public/index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['../public/styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['../public/app.js', 'text/javascript; charset=utf-8'],
  '/chart.js': ['../public/chart.js', 'text/javascript; charset=utf-8'],
  '/favicon.png': ['../public/favicon.png', 'image/png'],
  '/phosphor/style.css': ['../node_modules/@phosphor-icons/web/src/regular/style.css', 'text/css; charset=utf-8'],
  '/phosphor/Phosphor.woff2': ['../node_modules/@phosphor-icons/web/src/regular/Phosphor.woff2', 'font/woff2']
};
const cookieName = 'vita_session';

function readToken(request) {
  return request.headers.cookie?.split(';').map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
}

function setCookie(response, token, secure) {
  const age = token ? sessionSeconds : 0;
  response.setHeader('Set-Cookie',
    `${cookieName}=${token || ''}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`);
}

function validateOrigin(request) {
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (origin && origin !== `http://${host}` && origin !== `https://${host}`) {
    throw new RequestError('Источник запроса не разрешён.', 403);
  }
}

export async function startGateway(settings) {
  const schema = buildSchema(await readFile(new URL('./schema.graphql', import.meta.url), 'utf8'));
  const identity = serviceClient(settings.identityUrl, settings.serviceKey);
  const health = serviceClient(settings.healthUrl, settings.serviceKey);
  const secure = settings.secureCookie;

  async function startSession(action, input, { response }) {
    const { user, token } = await identity(action, input);
    if (action === 'demo') await health('seed', { ownerId: user.id });
    setCookie(response, token, secure);
    return user;
  }

  function withUser(action) {
    return (args, { user }) => {
      if (!user) throw new GraphQLError('Войдите в личный кабинет.', { extensions: { code: 'UNAUTHENTICATED' } });
      return health(action, { ...args, ownerId: user.id });
    };
  }

  const rootValue = {
    me: (args, { user }) => user,
    register: (args, context) => startSession('register', args, context),
    login: (args, context) => startSession('login', args, context),
    demo: (args, context) => startSession('demo', args, context),
    async logout(args, { response, token }) {
      await identity('logout', { token });
      setCookie(response, '', secure);
      return true;
    },
    measurements: withUser('measurements'),
    records: withUser('records'),
    addMeasurement: withUser('addMeasurement'),
    updateMeasurement: withUser('updateMeasurement'),
    deleteMeasurement: withUser('deleteMeasurement'),
    addRecord: withUser('addRecord'),
    updateRecord: withUser('updateRecord'),
    deleteRecord: withUser('deleteRecord')
  };

  return listen('gateway', settings.host, settings.port, async (request, response) => {
    const path = request.url?.split('?')[0];
    if (path === '/healthz' && request.method === 'GET') {
      return sendJson(response, 200, { status: 'ok' });
    }
    if (path === '/graphql' && request.method === 'POST') {
      validateOrigin(request);
      const body = await readJson(request);
      if (typeof body.query !== 'string') throw new RequestError('Укажите GraphQL-запрос.');
      const token = readToken(request);
      const user = token ? await identity('session', { token }) : null;
      const result = await graphql({
        schema,
        source: body.query,
        variableValues: body.variables,
        operationName: body.operationName,
        rootValue,
        contextValue: { user, response, token }
      });
      return sendJson(response, 200, result);
    }
    const file = Object.hasOwn(clientFiles, path) && clientFiles[path];
    if (!file || !['GET', 'HEAD'].includes(request.method)) {
      throw new RequestError('Страница не найдена.', 404);
    }
    const [location, type] = file;
    const data = await readFile(new URL(location, import.meta.url));
    response.writeHead(200, {
      'Content-Type': type,
      'Content-Length': data.length,
      'Content-Security-Policy': "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    });
    response.end(request.method === 'HEAD' ? undefined : data);
  });
}
