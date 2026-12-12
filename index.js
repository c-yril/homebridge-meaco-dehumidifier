'use strict';

const { isIPv4 } = require('node:net');
const { MeacoAccessory } = require('./lib/accessory');
const { Automation } = require('./lib/automation');
const { TuyaLink } = require('./lib/link');

const PLUGIN_NAME = 'homebridge-meaco-dehumidifier';
const PLATFORM_NAME = 'MeacoDehumidifier';

class MeacoPlatform {
  constructor(log, config, api) {
    this.log = log;
    this.api = api;
    this.cached = new Map();
    this.links = [];
    this.automations = [];

    api.on('didFinishLaunching', () => this.setup(config?.devices ?? []));
    api.on('shutdown', () => {
      this.automations.forEach((automation) => automation.stop());
      this.links.forEach((link) => link.stop());
    });
  }

  configureAccessory(accessory) {
    this.cached.set(accessory.UUID, accessory);
  }

  setup(devices) {
    const wanted = new Set();

    for (const device of devices) {
      // The IP is required: finding it from LAN broadcasts would let any host on the network choose it.
      if (!device.id || typeof device.key !== 'string' || device.key.length !== 16 || !isIPv4(device.ip ?? '')) {
        this.log.error(
          `Skipping "${device.name ?? device.id}": it needs a device ID, a 16-character local key and an IP address.`,
        );
        // Keep the cached accessory so a typo does not remove it from its HomeKit room.
        if (device.id) wanted.add(this.api.hap.uuid.generate(device.id));
        continue;
      }

      const uuid = this.api.hap.uuid.generate(device.id);
      wanted.add(uuid);

      const name = device.name || 'Dehumidifier';
      let accessory = this.cached.get(uuid);
      const isNew = !accessory;
      if (isNew) accessory = new this.api.platformAccessory(name, uuid);

      const link = new TuyaLink(device, this.log, name);
      new MeacoAccessory(this, accessory, link, name);
      this.links.push(link);
      const automation = new Automation(link, device.automation, this.log, name);
      this.automations.push(automation);
      automation.start();

      if (isNew) this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      link.start();
    }

    const stale = [...this.cached].filter(([uuid]) => !wanted.has(uuid)).map(([, a]) => a);
    if (stale.length) this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
  }
}

// Homebridge requires the initializer to be the module export.
module.exports = (api) => api.registerPlatform(PLATFORM_NAME, MeacoPlatform);
