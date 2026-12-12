'use strict';

// Arete Two data points, from make-all/tuya-local (meaco_aretetwo_dehumidifier.yaml).
const DP = { power: '1', target: '2', mode: '4', childLock: '14', humidity: '16', fault: '19' };
const NORMAL_MODE = 'manual';
const MODES = [
  { value: 'laundry', name: 'Laundry' },
  { value: 'sleep', name: 'Night' },
  { value: 'purify', name: 'Purify' },
];
const TANK_FULL_BIT = 1;
const TARGET = { min: 35, max: 70, step: 5 };

const clampTarget = (value) =>
  Math.min(TARGET.max, Math.max(TARGET.min, Math.round(value / TARGET.step) * TARGET.step));

class MeacoAccessory {
  constructor(platform, accessory, link, name) {
    const { Service, Characteristic: C, HapStatusError, HAPStatus } = platform.api.hap;
    this.link = link;
    this.log = platform.log;
    this.name = name;
    this.bindings = [];
    this.lastFault = 0;
    this.offline = () => new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);

    accessory
      .getService(Service.AccessoryInformation)
      .setCharacteristic(C.Manufacturer, 'Meaco')
      .setCharacteristic(C.Model, 'Arete Two')
      .setCharacteristic(C.SerialNumber, link.config.id);

    const service = (type, label, subtype) => {
      const existing = subtype ? accessory.getServiceById(type, subtype) : accessory.getService(type);
      if (existing) return existing;
      const created = accessory.addService(type, label, subtype);
      // Set only on creation, so a rename made in the Home app survives restarts.
      created.addOptionalCharacteristic(C.ConfiguredName);
      created.setCharacteristic(C.ConfiguredName, label);
      return created;
    };

    const dps = () => link.dps;
    const on = () => dps()[DP.power] === true;
    const tankFull = () => (Number(dps()[DP.fault] ?? 0) & TANK_FULL_BIT) !== 0;

    const main = service(Service.HumidifierDehumidifier, name);
    main.setPrimaryService(true);

    this.bind(main, C.Active, () => (on() ? 1 : 0), (v) => ({ [DP.power]: v === 1 }));

    main.getCharacteristic(C.TargetHumidifierDehumidifierState).updateValue(2).setProps({ validValues: [2] });
    this.bind(main, C.TargetHumidifierDehumidifierState, () => 2);

    this.bind(main, C.CurrentHumidifierDehumidifierState, () => {
      const state = C.CurrentHumidifierDehumidifierState;
      if (!on()) return state.INACTIVE;
      return tankFull() ? state.IDLE : state.DEHUMIDIFYING;
    });

    this.bind(main, C.CurrentRelativeHumidity, () => Number(dps()[DP.humidity] ?? 0));

    this.bind(
      main,
      C.RelativeHumidityDehumidifierThreshold,
      () => Number(dps()[DP.target] ?? TARGET.min),
      (v) => ({ [DP.target]: clampTarget(v) }),
    );

    this.bind(
      main,
      C.LockPhysicalControls,
      () => (dps()[DP.childLock] ? 1 : 0),
      (v) => ({ [DP.childLock]: v === 1 }),
    );

    for (const mode of MODES) {
      const toggle = service(Service.Switch, mode.name, mode.value);
      this.bind(
        toggle,
        C.On,
        () => on() && dps()[DP.mode] === mode.value,
        (v) => {
          if (v) return { [DP.power]: true, [DP.mode]: mode.value };
          // Turning off a mode that is not selected must not change the current one.
          return dps()[DP.mode] === mode.value ? { [DP.mode]: NORMAL_MODE } : null;
        },
      );
    }

    const tank = service(Service.ContactSensor, 'Tank Full');
    this.bind(tank, C.ContactSensorState, () => (tankFull() ? 1 : 0));

    link.on('change', () => this.refresh());
  }

  bind(service, type, read, write) {
    const characteristic = service.getCharacteristic(type);
    characteristic.onGet(() => {
      if (!this.link.online) throw this.offline();
      return read();
    });
    if (write) {
      characteristic.onSet(async (value) => {
        const dps = write(value);
        if (!dps) return;
        try {
          await this.link.set(dps);
        } catch (error) {
          this.log.warn(`${this.name}: command failed (${error.message}).`);
          throw this.offline();
        }
        // HAP stores the requested value after onSet returns; restore the applied one.
        setImmediate(() => this.refresh());
      });
    }
    this.bindings.push({ characteristic, read });
  }

  refresh() {
    if (!this.link.online) return;
    for (const { characteristic, read } of this.bindings) characteristic.updateValue(read());

    const fault = Number(this.link.dps['19'] ?? 0);
    if (fault !== this.lastFault) {
      this.lastFault = fault;
      if (fault) this.log.warn(`${this.name}: device reports fault bits ${fault}.`);
    }
  }
}

module.exports = { MeacoAccessory, clampTarget };
