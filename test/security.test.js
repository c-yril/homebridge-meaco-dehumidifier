'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { MessageParser, CommandType } = require('tuyapi/lib/message-parser');
const TuyAPI = require('tuyapi');
const { TuyaLink } = require('../lib/link');
const { harden } = require('../lib/harden');
const { probe } = require('../lib/probe');
const { fakeDevice, frame35, listen } = require('./fake-device');

const ID = 'bf0000000000000000test';
const KEY = '0123456789abcdef';
const DPS = { 1: true, 2: 50, 4: 'manual', 16: 61, 19: 0 };
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

/** An unencrypted, unsigned frame: what a host without the key can build. */
const forged = (command, text) => new MessageParser({ version: '3.1' })
  .encode({ data: Buffer.from(text), commandByte: command, sequenceN: 1 });

/** Connects to an impostor that sends `bytes`, and returns the link. */
async function attack(t, version, bytes) {
  let sent = false;
  const port = await listen(t, (socket) => {
    socket.once('data', () => socket.write(bytes, () => { sent = true; }));
    // 3.3 clients may not speak first.
    if (version === '3.3') socket.write(bytes, () => { sent = true; });
  });
  const link = new TuyaLink({ id: ID, key: KEY, ip: '127.0.0.1', port, version }, quiet, 'test');
  t.after(() => link.stop());
  link.start(); // Never resolves while the key negotiation goes unanswered.
  await sleep(300);
  assert.ok(sent, 'the impostor never sent its packet');
  return link;
}

const status = JSON.stringify({ dps: DPS });

for (const [title, version, bytes] of [
  ['plain JSON on 3.3', '3.3', forged(CommandType.STATUS, status)],
  ['a broadcast frame on 3.3', '3.3', forged(CommandType.UDP, status)],
  ['a broadcast frame on 3.4', '3.4', forged(CommandType.UDP, status)],
  ['a broadcast frame on 3.5', '3.5', forged(CommandType.UDP_NEW, status)],
]) {
  test(`forged status is ignored: ${title}`, async (t) => {
    const link = await attack(t, version, bytes);
    assert.deepStrictEqual(link.dps, {});
    assert.strictEqual(link.online, false);
  });
}

// An uncaught exception here would fail the test run, as it would stop Homebridge.
test('an unreadable key negotiation reply does not crash', async (t) => {
  const link = await attack(t, '3.5', frame35('fedcba9876543210', 4, 1, crypto.randomBytes(52)));
  assert.strictEqual(link.online, false);
});

test('a packet that makes tuyapi throw is reported as an error', () => {
  const device = harden(new TuyAPI({ id: ID, key: KEY, ip: '127.0.0.1', version: '3.4' }));
  const errors = [];
  device.on('error', (error) => errors.push(error));
  device.connectPromise = {};
  device._packetHandler({ commandByte: CommandType.SESS_KEY_NEG_RES, payload: false });
  assert.strictEqual(errors.length, 1);
});

for (const version of ['3.4', '3.5']) {
  test(`a genuine ${version} device can still be read`, async (t) => {
    const port = await fakeDevice(t, { version, key: KEY, dps: DPS });
    const result = await probe({ id: ID, key: KEY, ip: '127.0.0.1', port, version });
    assert.deepStrictEqual(result, { version, humidity: 61, mode: 'manual', power: true });
  });
}

test('the protocol version is found when the announced one is wrong', async (t) => {
  const port = await fakeDevice(t, { version: '3.4', key: KEY, dps: DPS });
  const result = await probe({ id: ID, key: KEY, ip: '127.0.0.1', port, version: 'auto' }, { timeoutMs: 1500 });
  assert.strictEqual(result.version, '3.4');
});

test('the connection test rejects a wrong key and bad input', async (t) => {
  const port = await fakeDevice(t, { version: '3.4', key: KEY, dps: DPS });
  const target = { id: ID, key: 'fedcba9876543210', ip: '127.0.0.1', port, version: '3.4' };
  await assert.rejects(probe(target, { timeoutMs: 800 }), /No answer/);
  await assert.rejects(probe({ ...target, key: 'short' }), /16 characters/);
  await assert.rejects(probe({ ...target, ip: 'example.com' }), /IP address/);
});

// On 3.3 the request is encrypted with the device's key, so echoing it back decrypts.
test('a host that only echoes our own request is not taken for the device', async (t) => {
  const port = await listen(t, (socket) => socket.on('data', (data) => socket.write(data)));
  const target = { id: ID, key: KEY, ip: '127.0.0.1', port, version: '3.3' };

  const link = new TuyaLink(target, quiet, 'test');
  t.after(() => link.stop());
  link.start();
  await sleep(300);
  assert.strictEqual(link.online, false);

  await assert.rejects(probe(target, { timeoutMs: 800 }), /No answer/);
});
