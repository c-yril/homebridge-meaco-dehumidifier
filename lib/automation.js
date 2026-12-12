'use strict';

const DEFAULTS = {
  enabled: true,
  nightStart: '23:00',
  nightEnd: '08:00',
  smartLaundry: true,
  humidityRise: 5,
  riseMinutes: 30,
  maxLaundryHours: 6,
  turnOn: false,
};
const TICK_MS = 30_000;

const toMinutes = (text, fallback) => {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(text).trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : toMinutes(fallback);
};

/**
 * Night mode on a schedule, Smart Laundry when humidity climbs. Acts only when a
 * period starts or humidity crosses a limit, so manual choices are left alone.
 */
class Automation {
  constructor(link, options, log, name, now = () => new Date()) {
    this.link = link;
    this.options = { ...DEFAULTS, ...options };
    this.log = log;
    this.name = name;
    this.now = now;
    this.start_ = toMinutes(this.options.nightStart, DEFAULTS.nightStart);
    this.end = toMinutes(this.options.nightEnd, DEFAULTS.nightEnd);
    this.phase = null;
    this.nightApplied = false;
    this.laundry = null;
    this.samples = [];
  }

  start() {
    if (!this.options.enabled) return;
    this.listener = () => this.evaluate();
    this.link.on('change', this.listener);
    this.timer = setInterval(this.listener, TICK_MS);
  }

  stop() {
    clearInterval(this.timer);
    if (this.listener) this.link.off('change', this.listener);
  }

  isNight(date) {
    const minute = date.getHours() * 60 + date.getMinutes();
    return this.start_ <= this.end
      ? minute >= this.start_ && minute < this.end
      : minute >= this.start_ || minute < this.end;
  }

  evaluate() {
    const { dps, online } = this.link;
    if (!online || dps['1'] === undefined || dps['4'] === undefined) return;

    const date = this.now();
    const power = dps['1'] === true;
    const active = power || this.options.turnOn;
    const phase = !active ? 'off' : this.isNight(date) ? 'night' : 'day';
    const changed = phase !== this.phase;
    this.phase = phase;

    if (phase === 'off') {
      this.laundry = null;
      this.samples = [];
      return;
    }

    if (phase === 'night') {
      this.laundry = null;
      this.samples = [];
      if (changed) {
        this.nightApplied = true;
        this.apply('sleep', 'night period', power);
      }
      return;
    }

    if (this.nightApplied) {
      this.nightApplied = false;
      if (dps['4'] === 'sleep') this.apply('manual', 'night period over', power);
    }
    if (this.options.smartLaundry) this.watchHumidity(date.getTime());
  }

  watchHumidity(time) {
    const { dps } = this.link;
    const humidity = Number(dps['16']);
    if (!Number.isFinite(humidity)) return;
    const target = Number(dps['2'] ?? 50);
    const power = dps['1'] === true;

    if (this.laundry) {
      if (dps['4'] !== 'laundry') {
        // Someone chose another mode.
        this.laundry = null;
        this.samples = [];
        return;
      }
      const dry = humidity <= Math.max(this.laundry.baseline, target);
      const tooLong = time - this.laundry.since >= this.options.maxLaundryHours * 3_600_000;
      if (dry || tooLong) {
        const { previous } = this.laundry;
        this.laundry = null;
        this.samples = [];
        this.apply(previous, dry ? `humidity back to ${humidity}%` : 'Smart Laundry time limit', power);
      }
      return;
    }

    // The device reports humidity only when it changes, so the newest sample
    // older than the window is still the value at the start of the window.
    const since = time - this.options.riseMinutes * 60_000;
    if (this.samples.at(-1)?.humidity !== humidity) this.samples.push({ time, humidity });
    while (this.samples.length > 1 && this.samples[1].time <= since) this.samples.shift();

    const baseline = Math.min(...this.samples.map((s) => s.humidity));
    if (humidity - baseline < this.options.humidityRise || humidity <= target) return;
    if (dps['4'] === 'laundry') return;

    const previous = dps['4'] === 'sleep' ? 'manual' : dps['4'];
    this.laundry = { since: time, baseline, previous };
    this.apply('laundry', `humidity rose from ${baseline}% to ${humidity}%`, power);
  }

  apply(mode, reason, power) {
    if (power && this.link.dps['4'] === mode) return;
    this.log.info(`${this.name}: switching to ${mode} mode (${reason}).`);
    const dps = power ? { 4: mode } : { 1: true, 4: mode };
    this.link.set(dps).catch((error) => {
      this.log.warn(`${this.name}: automatic mode change failed (${error.message}).`);
      // Try again on the next tick.
      this.phase = null;
      this.laundry = null;
    });
  }
}

module.exports = { Automation, DEFAULTS };
