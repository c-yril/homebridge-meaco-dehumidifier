'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const path = require('node:path');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { MessageParser, CommandType } = require('tuyapi/lib/message-parser');
const { UDP_KEY } = require('tuyapi/lib/config');
const { listDevices } = require('../lib/tuya-cloud');
const { scan } = require('../lib/discovery');

test('the device list is fetched with signed requests, page by page', async () => {
  const calls = [];
  const replies = [
    { access_token: 'token-1' },
    { devices: [{ id: 'aaa', name: 'Lamp', local_key: 'k1', category: 'dj' }], has_more: true, last_row_key: 'r 1' },
    { devices: [{ id: 'bbb', name: 'Dryer', local_key: 'k2', category: 'cs' }], has_more: false },
  ];
  const fetch = async (url, options) => {
    calls.push({ url: new URL(url), options });
    return { json: async () => ({ success: true, result: replies.shift() }) };
  };

  const devices = await listDevices({ accessId: 'access', accessSecret: 'secret', region: 'eu' }, { fetch });

  assert.deepStrictEqual(devices, [
    { id: 'aaa', name: 'Lamp', key: 'k1', dehumidifier: false },
    { id: 'bbb', name: 'Dryer', key: 'k2', dehumidifier: true },
  ]);
  assert.ok(calls.every((c) => c.url.hostname === 'openapi.tuyaeu.com' && c.options.redirect === 'error'));
  assert.strictEqual(calls[2].url.searchParams.get('last_row_key'), 'r 1');
  assert.ok(calls.every((c) => !JSON.stringify(c.options.headers).includes('secret')));

  // The signature covers the token and the unencoded, sorted query.
  const { headers } = calls[2].options;
  const empty = crypto.createHash('sha256').update('').digest('hex');
  const text = `access${'token-1'}${headers.t}GET\n${empty}\n\n`
    + '/v1.0/iot-01/associated-users/devices?last_row_key=r 1&size=50';
  assert.strictEqual(headers.sign, crypto.createHmac('sha256', 'secret').update(text).digest('hex').toUpperCase());
});

test('the access secret is only used with a known region', async () => {
  const fetch = async () => assert.fail('no request expected');
  for (const region of ['evil.example', 'toString', undefined]) {
    await assert.rejects(listDevices({ accessId: 'a', accessSecret: 'b', region }, { fetch }), /Unknown region/);
  }
});

test('a Tuya error is shown to the user', async () => {
  const fetch = async () => ({ json: async () => ({ success: false, code: 1004, msg: 'sign invalid' }) });
  await assert.rejects(
    listDevices({ accessId: 'a', accessSecret: 'b', region: 'eu' }, { fetch }),
    /sign invalid \(code 1004\)/,
  );
});

test('broadcasting devices are listed with the sender address', async () => {
  const port = 26999;
  const announce = new MessageParser({ key: UDP_KEY, version: '3.3' }).encode({
    data: JSON.stringify({ gwId: 'bf0000000000000000test', ip: '10.9.9.9', version: '3.4' }),
    commandByte: CommandType.UDP,
    sequenceN: 1,
  });
  const socket = dgram.createSocket('udp4');
  const timer = setInterval(() => {
    socket.send('not a tuya packet', port, '127.0.0.1');
    socket.send(announce, port, '127.0.0.1');
  }, 50);

  try {
    assert.deepStrictEqual(await scan({ ports: [port], timeoutMs: 300 }), [
      { id: 'bf0000000000000000test', version: '3.4', ip: '127.0.0.1' },
    ]);
  } finally {
    clearInterval(timer);
    socket.close();
  }
});

test('the settings server starts and answers the screen', async (t) => {
  const server = fork(path.join(__dirname, '..', 'homebridge-ui', 'server.js'), { silent: true });
  t.after(() => server.kill());
  const [ready] = await once(server, 'message');
  assert.strictEqual(ready.action, 'ready');

  server.send({ action: 'request', requestId: '1', path: '/test', body: { id: 'x', key: 'short' } });
  const [{ payload }] = await once(server, 'message');
  assert.strictEqual(payload.success, false);
  assert.match(payload.data.message, /16 characters/);
});
