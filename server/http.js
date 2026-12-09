import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function sameSecret(left, right) {
  const a = Buffer.from(left || '');
  const b = Buffer.from(right || '');
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function readJson(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new RequestError('Ожидается запрос в формате JSON.', 415);
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 64 * 1024) {
      request.resume();
      throw new RequestError('Слишком большой запрос.', 413);
    }
    chunks.push(chunk);
  }

  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new RequestError('Некорректный JSON.');
  }
}

export function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(JSON.stringify(body));
}

export async function listen(name, host, port, handle) {
  const server = createServer(async (request, response) => {
    try {
      await handle(request, response);
    } catch (error) {
      const expected = error instanceof RequestError;
      if (!expected) console.error(`[${name}]`, error.message);
      if (response.headersSent) return response.destroy();
      sendJson(response, expected ? error.status : 500, {
        error: expected ? error.message : 'Внутренняя ошибка сервиса.'
      });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  console.log(`[${name}] http://${host}:${server.address().port}`);
  return server;
}

export function listenService(name, { host, port, serviceKey }, actions) {
  if (!serviceKey) throw new Error('Требуется SERVICE_KEY.');
  return listen(name, host, port, async (request, response) => {
    if (request.method === 'GET' && request.url === '/healthz') {
      return sendJson(response, 200, { status: 'ok' });
    }
    const route = request.url?.slice(1);
    if (request.method !== 'POST' || !Object.hasOwn(actions, route)) {
      throw new RequestError('Маршрут не найден.', 404);
    }
    if (!sameSecret(request.headers['x-service-key'], serviceKey)) {
      throw new RequestError('Доступ разрешён внутренним сервисам.', 403);
    }
    const result = await actions[route](await readJson(request));
    sendJson(response, 200, { data: result });
  });
}

export function serviceClient(baseUrl, serviceKey) {
  return async (action, input = {}) => {
    let response;
    try {
      response = await fetch(new URL(action, baseUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Service-Key': serviceKey },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(6000)
      });
    } catch {
      throw new RequestError('Сервис временно недоступен. Повторите попытку.', 503);
    }
    const payload = await response.json();
    if (!response.ok) throw new RequestError(payload.error, response.status);
    return payload.data;
  };
}
