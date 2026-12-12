'use strict';

const { EventEmitter } = require('node:events');
const TuyAPI = require('tuyapi');
const { harden, readDps } = require('./harden');

const VERSIONS = ['3.5', '3.4', '3.3'];
const FIRST_DATA_TIMEOUT_MS = 8000;
const MAX_RETRY_MS = 60_000;

/** Persistent LAN connection to one device. Emits "change" when data points change. */
class TuyaLink extends EventEmitter {
  constructor(config, log, name) {
    super();
    this.config = config;
    this.log = log;
    this.name = name;
    this.dps = {};
    this.online = false;
    this.stopped = false;
    this.attempt = 0;
    this.device = null;
  }

  async start() {
    if (this.stopped) return;

    const { id, key, ip, port } = this.config;
    const fixed = this.config.version && this.config.version !== 'auto' ? String(this.config.version) : null;
    const version = fixed ?? VERSIONS[this.attempt % VERSIONS.length];

    let device;
    try {
      device = harden(new TuyAPI({ id, key, ip, port, version, issueRefreshOnConnect: false }));
    } catch (error) {
      this.log.error(`${this.name}: ${error.message}`);
      this.emit('failed', error.message);
      return;
    }
    this.device = device;

    const receive = (payload) => {
      const dps = readDps(payload);
      if (device !== this.device || !dps) return;
      clearTimeout(this.firstDataTimer);
      if (!this.online) {
        this.online = true;
        // Stay on the version that worked.
        this.config = { ...this.config, version: device.device.version };
        this.log.info(`${this.name}: connected (protocol ${device.device.version}).`);
      }
      Object.assign(this.dps, dps);
      this.emit('change');
    };

    device.on('data', receive);
    device.on('dp-refresh', receive);
    device.on('error', (error) => this.log.debug(`${this.name}: ${error?.message ?? error}`));
    device.on('disconnected', () => this.retry(device, 'disconnected'));

    try {
      this.firstDataTimer = setTimeout(() => this.retry(device, 'no data received'), FIRST_DATA_TIMEOUT_MS);
      await device.connect();
    } catch (error) {
      this.retry(device, error.message);
    }
  }

  retry(device, reason) {
    if (device !== this.device) return;
    const wasOnline = this.online;
    this.discard();
    if (this.stopped) return;

    if (!wasOnline) this.attempt += 1;
    const delay = Math.min(MAX_RETRY_MS, 2000 * 2 ** Math.min(this.attempt, 5));
    const message = `${this.name}: ${reason}; retrying in ${delay / 1000}s.`;
    // Warn once the automatic protocol versions have all failed, then stay quiet.
    if (wasOnline || this.attempt === VERSIONS.length) this.log.warn(message);
    else this.log.debug(message);
    if (wasOnline) this.attempt = 0;
    this.retryTimer = setTimeout(() => this.start(), delay);
    this.emit('failed', reason);
  }

  discard() {
    clearTimeout(this.firstDataTimer);
    clearTimeout(this.retryTimer);
    const device = this.device;
    this.device = null;
    this.online = false;
    if (!device) return;
    device.removeAllListeners();
    device.on('error', () => {});
    device.disconnect();
    device.client?.destroy();
  }

  async set(dps) {
    if (!this.online) throw new Error('not connected');
    await this.device.set({
      multiple: true,
      data: dps,
      // The device sends no reply when the value is unchanged.
      shouldWaitForResponse: false,
    });
    Object.assign(this.dps, dps);
    this.emit('change');
  }

  stop() {
    this.stopped = true;
    this.discard();
  }
}

module.exports = { TuyaLink };
