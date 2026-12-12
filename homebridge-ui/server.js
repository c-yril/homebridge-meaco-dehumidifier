'use strict';

// Runs in a child process of the Homebridge UI, only while the plugin's
// settings are open. Credentials are used for one request and not kept.

const { listDevices } = require('../lib/tuya-cloud');
const { scan } = require('../lib/discovery');
const { probe } = require('../lib/probe');

(async () => {
  // The UI library is an ES module.
  const { HomebridgePluginUiServer, RequestError } = await import('@homebridge/plugin-ui-utils');
  const server = new HomebridgePluginUiServer();

  const route = (path, handler) => server.onRequest(path, async (body) => {
    try {
      return await handler(body);
    } catch (error) {
      throw new RequestError(error.message, { status: 400 });
    }
  });

  route('/cloud/devices', ({ accessId, accessSecret, region }) => listDevices({ accessId, accessSecret, region }));
  route('/scan', () => scan());
  // The port is not taken from the request.
  route('/test', ({ id, key, ip, version }) => probe({ id, key, ip, version }));

  server.ready();
})();
