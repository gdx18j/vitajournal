import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { startAuth } from '../server/auth.js';
import { startHealth } from '../server/health.js';
import { startGateway } from '../server/gateway.js';

const servers = [];
const temporaryDirectory = resolve(tmpdir());
const folderPrefix = 'vitajournal-test-';
let directory;
let origin;
let identityUrl;
const endpoint = server => `http://127.0.0.1:${server.address().port}/`;

before(async () => {
  directory = await mkdtemp(join(temporaryDirectory, folderPrefix));
  const options = { host: '127.0.0.1', port: 0, serviceKey: 'integration-test', dataDir: directory };
  servers.push(await startAuth(options));
  servers.push(await startHealth(options));
  identityUrl = endpoint(servers[0]);
  servers.push(await startGateway({ ...options, identityUrl, healthUrl: endpoint(servers[1]) }));
  origin = endpoint(servers[2]);
});

after(async () => {
  await Promise.all(servers.map(server => new Promise(resolveClosed => server.close(resolveClosed))));
  if (directory && dirname(resolve(directory)) === temporaryDirectory && directory.startsWith(join(temporaryDirectory, folderPrefix))) {
    await rm(directory, { recursive: true, force: true });
  }
});

function client() {
  let cookie;
  return async (query, variables) => {
    const headers = { 'Content-Type': 'application/json' };
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(new URL('graphql', origin), {
      method: 'POST', headers, body: JSON.stringify({ query, variables })
    });
    if (response.headers.has('set-cookie')) {
      assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
      cookie = response.headers.get('set-cookie').split(';')[0];
    }
    assert.equal(response.status, 200);
    return response.json();
  };
}

test('главная страница и клиентские ресурсы доступны', async () => {
  const resources = [
    ['', 'text/html'],
    ['app.js', 'text/javascript'],
    ['styles.css', 'text/css'],
    ['favicon.png', 'image/png'],
    ['phosphor/Phosphor.woff2', 'font/woff2']
  ];
  for (const [path, contentType] of resources) {
    const response = await fetch(new URL(path, origin));
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-type').startsWith(contentType));
    await response.arrayBuffer();
  }
});

test('демо-аккаунты получают собственный набор измерений', async () => {
  const first = client();
  const second = client();
  const demo = 'mutation { demo { id demo } }';
  const account = (await first(demo)).data.demo;
  assert.equal(account.demo, true);
  assert.notEqual(account.id, (await second(demo)).data.demo.id);

  const readings = 'query { measurements { id kind } records { id } }';
  const initial = (await first(readings)).data;
  assert.equal(new Set(initial.measurements.map(item => item.kind)).size, 4);
  assert.equal(initial.records.length, 3);

  const id = initial.measurements[0].id;
  await first('mutation($id: ID!) { deleteMeasurement(id: $id) }', { id });
  assert.equal((await first(readings)).data.measurements.length, initial.measurements.length - 1);
  assert.equal((await second(readings)).data.measurements.length, initial.measurements.length);
});

test('показатели и медицинские записи доступны только владельцу', async () => {
  const alice = client();
  const bob = client();
  const anonymous = client();
  const register = 'mutation($name: String!, $email: String!, $password: String!) { register(name:$name,email:$email,password:$password) { id } }';
  const password = 'example-password';
  assert.ok((await alice(register, { name: 'Алиса', email: 'alice@example.test', password })).data.register.id);
  assert.ok((await bob(register, { name: 'Боб', email: 'bob@example.test', password })).data.register.id);

  const input = {
    kind: 'PRESSURE', value: 120, secondary: 78,
    measuredAt: new Date().toISOString(), note: 'Пробный замер'
  };
  const mutation = 'mutation($input: MeasurementInput!) { addMeasurement(input:$input) { id value secondary } }';
  assert.equal((await anonymous(mutation, { input })).errors[0].extensions.code, 'UNAUTHENTICATED');
  assert.match((await alice(mutation, { input: { ...input, secondary: 130 } })).errors[0].message, /Нижнее давление/);
  const added = (await alice(mutation, { input })).data.addMeasurement;
  assert.equal(added.secondary, 78);
  const edit = 'mutation($id: ID!, $input: MeasurementInput!) { updateMeasurement(id:$id,input:$input) { value } }';
  assert.match((await bob(edit, { id: added.id, input })).errors[0].message, /не найдена/);
  assert.equal((await alice(edit, { id: added.id, input: { ...input, value: 124 } })).data.updateMeasurement.value, 124);

  const note = { category: 'NOTE', title: 'Проверка', details: 'Пример текста', recordedAt: new Date().toISOString() };
  const addRecord = 'mutation($input: MedicalRecordInput!) { addRecord(input:$input) { id title } }';
  const record = (await alice(addRecord, { input: note })).data.addRecord;
  const remove = 'mutation($id: ID!) { deleteRecord(id:$id) }';
  assert.deepEqual((await bob('query { measurements { id } records { id } }')).data, { measurements: [], records: [] });
  assert.match((await bob(remove, { id: record.id })).errors[0].message, /не найдена/);

  await alice('mutation { logout }');
  assert.equal((await alice('{ me { id } }')).data.me, null);
  const login = 'mutation($password: String!) { login(email:"alice@example.test",password:$password) { id } }';
  assert.match((await alice(login, { password: 'wrong-password' })).errors[0].message, /Неверная/);
  assert.ok((await alice(login, { password })).data.login.id);
  assert.equal((await alice('query { records { id } }')).data.records[0].id, record.id);
  assert.equal((await alice(remove, { id: record.id })).data.deleteRecord, true);
});

test('сервис входа проверяет ключ внутреннего доступа', async () => {
  const response = await fetch(new URL('session', identityUrl), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal(response.status, 403);
  await response.json();
});
