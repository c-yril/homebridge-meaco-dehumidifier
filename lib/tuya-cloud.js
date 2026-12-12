'use strict';

// One-off device list from the official Tuya IoT API, used to fetch local keys
// during setup. Nothing here runs while the plugin controls a device.

const { createHash, createHmac } = require('node:crypto');

// A fixed list, so the access secret can only ever be used against Tuya.
const HOSTS = {
  eu: 'openapi.tuyaeu.com',
  'eu-west': 'openapi-weaz.tuyaeu.com',
  us: 'openapi.tuyaus.com',
  'us-east': 'openapi-ueaz.tuyaus.com',
  cn: 'openapi.tuyacn.com',
  in: 'openapi.tuyain.com',
  sg: 'openapi-sg.iotbing.com',
};

const DEHUMIDIFIER_CATEGORY = 'cs';
const MAX_PAGES = 20;

function sign({ accessId, accessSecret, token = '', time, path }) {
  const bodyHash = createHash('sha256').update('').digest('hex');
  const request = `GET\n${bodyHash}\n\n${path}`;
  return createHmac('sha256', accessSecret).update(accessId + token + time + request).digest('hex').toUpperCase();
}

async function get({ host, accessId, accessSecret, token, path, query, fetch }) {
  const time = String(Date.now());
  const keys = Object.keys(query).sort();
  // Tuya signs the query unencoded, sorted by name.
  const signed = `${path}?${keys.map((k) => `${k}=${query[k]}`).join('&')}`;
  const url = `https://${host}${path}?${new URLSearchParams(keys.map((k) => [k, query[k]]))}`;

  const response = await fetch(url, {
    headers: {
      client_id: accessId,
      sign: sign({ accessId, accessSecret, token, time, path: signed }),
      t: time,
      sign_method: 'HMAC-SHA256',
      ...(token && { access_token: token }),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  const body = await response.json();
  if (!body.success) throw new Error(`Tuya said: ${body.msg ?? response.status} (code ${body.code ?? '?'})`);
  return body.result;
}

/** All devices linked to the cloud project, with their local keys. */
async function listDevices({ accessId, accessSecret, region }, { fetch = globalThis.fetch } = {}) {
  const host = Object.hasOwn(HOSTS, region) ? HOSTS[region] : null;
  if (!host) throw new Error('Unknown region.');
  if (!accessId || !accessSecret) throw new Error('Enter the Access ID and the Access Secret.');

  const call = (path, query, token) => get({ host, accessId, accessSecret, token, path, query, fetch });
  const { access_token: token } = await call('/v1.0/token', { grant_type: '1' });

  const found = [];
  let lastRowKey;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = { size: '50', ...(lastRowKey && { last_row_key: lastRowKey }) };
    const result = await call('/v1.0/iot-01/associated-users/devices', query, token);
    found.push(...(result.devices ?? result.list ?? []));
    lastRowKey = result.last_row_key;
    if (!result.has_more || !lastRowKey) break;
  }

  return found.map((d) => ({
    id: String(d.id),
    name: String(d.name ?? d.id),
    key: String(d.local_key ?? ''),
    dehumidifier: d.category === DEHUMIDIFIER_CATEGORY,
  }));
}

module.exports = { HOSTS, listDevices, sign };
