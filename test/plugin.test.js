'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { setTimeout: sleep } = require('node:timers/promises');
const Stub = require('@tuyapi/stub');
const { MessageParser } = require('tuyapi/lib/message-parser');
// Homebridge does not export this module, so load it by path.
const { HomebridgeAPI } = require('../node_modules/homebridge/dist/api.js');
const { clampTarget } = require('../lib/accessory');
const register = require('..');

const ID = 'bf0000000000000000test';
const KEY = '0123456789abcdef';
const PORT = 26668;

const until = async (check, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (check()) return;
  assert.fail(`timed out waiting for ${check}`);
};

test('target humidity is clamped to what the device accepts', () => {
  assert.deepStrictEqual([0, 37, 38, 72, 100].map(clampTarget), [35, 35, 40, 70, 70]);
});

test('HomeKit and a simulated device stay in sync over TCP', async (t) => {
  const stub = new Stub({
    id: ID,
    key: KEY,
    state: { 1: false, 2: 50, 4: 'manual', 14: false, 16: 63, 19: 0 },
  });
  stub.parser = new MessageParser({ key: KEY, version: 3.3 });
  stub.startServer(PORT);

  const api = new HomebridgeAPI();
  const { Service, Characteristic: C } = api.hap;
  let Platform;
  api.registerPlatform = (_name, ctor) => { Platform = ctor; };
  const registered = [];
  api.registerPlatformAccessories = (_p, _n, list) => registered.push(...list);
  register(api);

  const logs = [];
  const log = Object.fromEntries(['info', 'warn', 'error', 'debug'].map((l) => [l, (m) => logs.push(m)]));
  const platform = new Platform(
    log,
    { devices: [{ id: ID, key: KEY, ip: '127.0.0.1', port: PORT, version: '3.3', automation: { enabled: false } }] },
    api,
  );
  t.after(() => { platform.links.forEach((l) => l.stop()); stub.shutdown(); });
  api.signalFinished();

  const [accessory] = registered;
  const main = accessory.getService(Service.HumidifierDehumidifier);
  const value = (service, type) => service.getCharacteristic(type).value;
  await until(() => value(main, C.CurrentRelativeHumidity) === 63);
  assert.strictEqual(value(main, C.RelativeHumidityDehumidifierThreshold), 50);
  assert.strictEqual(value(main, C.Active), 0);

  // HomeKit to device.
  await main.getCharacteristic(C.Active).handleSetRequest(1);
  await until(() => stub.state[1] === true);

  await main.getCharacteristic(C.RelativeHumidityDehumidifierThreshold).handleSetRequest(72);
  await until(() => stub.state[2] === 70);
  await until(() => value(main, C.RelativeHumidityDehumidifierThreshold) === 70);

  const laundry = accessory.getServiceById(Service.Switch, 'laundry');
  const night = accessory.getServiceById(Service.Switch, 'sleep');
  await laundry.getCharacteristic(C.On).handleSetRequest(true);
  await until(() => stub.state[4] === 'laundry');
  await night.getCharacteristic(C.On).handleSetRequest(false);
  await sleep(200);
  assert.strictEqual(stub.state[4], 'laundry');
  await laundry.getCharacteristic(C.On).handleSetRequest(false);
  await until(() => stub.state[4] === 'manual');

  // Device to HomeKit.
  stub.setProperty('19', 1);
  const tank = accessory.getService(Service.ContactSensor);
  await until(() => value(tank, C.ContactSensorState) === 1);
  assert.strictEqual(value(main, C.CurrentHumidifierDehumidifierState), 1);

  // Lost device reads as "No Response".
  stub.shutdown();
  await until(() => !platform.links[0].online);
  await assert.rejects(main.getCharacteristic(C.Active).handleGetRequest());
});
