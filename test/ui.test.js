'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'homebridge-ui', 'public', 'index.html'), 'utf8');
const KEY = '0123456789abcdef';

/** Loads the settings screen with a stand-in for the Homebridge UI. */
function open(routes, config = []) {
  const saved = [];
  const requests = [];
  const homebridge = {
    showSchemaForm() {},
    hideSchemaForm() {},
    showSpinner() {},
    hideSpinner() {},
    getPluginConfig: async () => structuredClone(config),
    updatePluginConfig: async (next) => { config = structuredClone(next); },
    savePluginConfig: async () => saved.push(config),
    request: async (route, body) => {
      requests.push([route, structuredClone(body)]);
      return routes[route](body);
    },
  };
  const { window } = new JSDOM(html, {
    runScripts: 'dangerously',
    beforeParse: (w) => { w.homebridge = homebridge; },
  });
  const $ = (id) => window.document.getElementById(id);
  const type = (id, value) => {
    $(id).value = value;
    $(id).dispatchEvent(new window.Event('input'));
  };
  const click = async (element) => {
    (typeof element === 'string' ? $(element) : element).click();
    await sleep(20);
  };
  return { $, type, click, saved, requests };
}

test('picking a device from the Tuya list finds it, tests it and saves it', async () => {
  const page = open({
    '/cloud/devices': () => [
      { id: 'lamp0000000000', name: 'Lamp', key: KEY, dehumidifier: false },
      { id: 'dryer000000000', name: '<img src=x onerror=alert(1)>', key: KEY, dehumidifier: true },
    ],
    '/scan': () => [{ id: 'dryer000000000', ip: '192.168.1.20', version: '3.4' }],
    '/test': () => ({ version: '3.4', humidity: 61, mode: 'manual', power: true }),
  }, [{ platform: 'MeacoDehumidifier', devices: [{ id: 'dryer000000000', automation: { turnOn: true } }] }]);

  page.type('access-id', 'access');
  page.type('access-secret', 'secret');
  await page.click('list');
  const items = page.$('devices').querySelectorAll('button');
  assert.strictEqual(items.length, 1, 'only dehumidifiers are listed');
  assert.strictEqual(page.$('devices').querySelector('img'), null, 'names are shown as text');

  await page.click(items[0]);
  assert.match(page.$('status').textContent, /Connected\. Humidity 61 %/);
  await page.click('add');

  assert.deepStrictEqual(page.saved.at(-1)[0].devices, [{
    id: 'dryer000000000',
    automation: { turnOn: true },
    name: '<img src=x onerror=alert(1)>',
    key: KEY,
    ip: '192.168.1.20',
    version: '3.4',
  }]);
  assert.ok(!JSON.stringify(page.saved).includes('secret'), 'the access secret is not saved');
});

test('a typed key is kept when the device is not found, and can be saved anyway', async () => {
  const page = open({
    '/scan': () => [],
    '/test': () => { throw new Error('No answer.'); },
  });

  await page.click('tab-manual');
  page.type('id', 'dryer000000000');
  page.type('key', KEY);
  await page.click('connect');
  assert.match(page.$('status').textContent, /Not found on the network/);
  assert.strictEqual(page.$('add').hidden, true);

  page.type('ip', '192.168.1.30');
  await page.click('connect');
  assert.strictEqual(page.$('add').textContent, 'Add anyway');
  await page.click('add');

  assert.deepStrictEqual(page.saved.at(-1), [{
    platform: 'MeacoDehumidifier',
    name: 'Meaco Dehumidifier',
    devices: [{ name: 'Dehumidifier', id: 'dryer000000000', key: KEY, ip: '192.168.1.30', version: 'auto' }],
  }]);
});
