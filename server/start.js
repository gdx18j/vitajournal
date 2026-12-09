import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { startAuth } from './auth.js';
import { startHealth } from './health.js';
import { startGateway } from './gateway.js';

const role = process.argv[2] || 'local';
const shared = {
  host: process.env.HOST || '127.0.0.1',
  serviceKey: process.env.SERVICE_KEY || (role === 'local' ? randomBytes(32).toString('hex') : undefined),
  mongoUri: process.env.MONGO_URI,
  dataDir: resolve(process.env.VITA_DATA_DIR || '.data')
};
const gateway = {
  ...shared,
  port: Number(process.env.PORT ?? 4173),
  secureCookie: process.env.SECURE_COOKIE === 'true',
  identityUrl: process.env.IDENTITY_URL,
  healthUrl: process.env.HEALTH_URL
};
const servers = [];
const localServiceUrl = server => `http://127.0.0.1:${server.address().port}/`;

try {
  if (!shared.serviceKey) throw new Error('Укажите SERVICE_KEY для связи сервисов.');
  if (role === 'local') {
    const internal = { ...shared, host: '127.0.0.1', port: 0 };
    const identity = await startAuth(internal);
    servers.push(identity);
    const health = await startHealth(internal);
    servers.push(health);
    servers.push(await startGateway({
      ...gateway, identityUrl: localServiceUrl(identity), healthUrl: localServiceUrl(health)
    }));
    console.log(`[storage] ${shared.mongoUri ? 'MongoDB' : foldersDescription(shared.dataDir)}`);
  } else if (role === 'identity') {
    servers.push(await startAuth({ ...shared, port: Number(process.env.PORT ?? 4181) }));
  } else if (role === 'health') {
    servers.push(await startHealth({ ...shared, port: Number(process.env.PORT ?? 4182) }));
  } else if (role === 'gateway' && gateway.identityUrl && gateway.healthUrl) {
    servers.push(await startGateway(gateway));
  } else {
    throw new Error('Укажите роль local, identity, health или gateway с адресами сервисов.');
  }
} catch (error) {
  console.error(`[startup] ${error.message}`);
  await Promise.all(servers.map(server => new Promise(resolveClosed => server.close(resolveClosed))));
  process.exitCode = 1;
}

function foldersDescription(directory) {
  return `локальный режим, данные в ${directory}`;
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    for (const server of servers) server.close();
  });
}
