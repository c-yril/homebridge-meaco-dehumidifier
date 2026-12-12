'use strict';

const { isIPv4 } = require('node:net');
const { TuyaLink } = require('./link');

const VERSIONS = ['3.5', '3.4', '3.3'];
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

function attempt(config, timeoutMs) {
  return new Promise((resolve) => {
    const link = new TuyaLink(config, quiet, 'test');
    let timer;
    const done = (result) => {
      clearTimeout(timer);
      link.stop();
      resolve(result);
    };
    timer = setTimeout(done, timeoutMs, null);
    link.on('change', () => {
      // A first update can be partial: wait for power and humidity.
      if (link.dps['1'] === undefined || link.dps['16'] === undefined) return;
      done({ version: link.config.version, dps: link.dps });
    });
    link.on('failed', () => done(null));
    link.start();
  });
}

/** Connects once and reads the state. Throws if the device cannot be read. */
async function probe({ id, key, ip, port, version }, { timeoutMs = 9000 } = {}) {
  if (!id || typeof id !== 'string') throw new Error('Enter the device ID.');
  if (typeof key !== 'string' || key.length !== 16) throw new Error('The local key is 16 characters long.');
  if (!isIPv4(ip ?? '')) throw new Error('Enter the device IP address, like 192.168.1.20.');

  const fixed = VERSIONS.includes(version) ? version : null;
  // Try the announced version first, then the others.
  const order = fixed ? [fixed, ...VERSIONS.filter((v) => v !== fixed)] : VERSIONS;
  for (const candidate of order) {
    const result = await attempt({ id, key, ip, port, version: candidate }, timeoutMs);
    if (result) {
      const { dps } = result;
      return {
        version: result.version,
        humidity: dps['16'],
        mode: dps['4'] ?? null,
        power: dps['1'],
      };
    }
  }
  throw new Error(
    'No answer. Check the IP and local key, close the Meaco / Smart Life app, '
    + 'and stop Homebridge from using this device if it already does.',
  );
}

module.exports = { probe };
