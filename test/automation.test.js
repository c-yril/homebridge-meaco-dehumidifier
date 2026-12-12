'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { Automation } = require('../lib/automation');

const setup = (start, dps = {}, options = {}) => {
  const link = new EventEmitter();
  link.online = true;
  link.dps = { 1: true, 2: 50, 4: 'manual', 16: 55, ...dps };
  link.sent = [];
  link.set = async (data) => {
    link.sent.push(data);
    Object.assign(link.dps, data);
    link.emit('change');
  };
  let date = new Date(`2026-12-12T${start}:00`);
  const log = { info() {}, warn() {} };
  const automation = new Automation(link, options, log, 'test', () => date);
  link.on('change', () => automation.evaluate());
  return {
    link,
    at(time, changes = {}, day = 12) {
      date = new Date(`2026-12-${day}T${time}:00`);
      Object.assign(link.dps, changes);
      automation.evaluate();
      return link.dps['4'];
    },
  };
};

test('night mode from 23:00 to 08:00', () => {
  const { at } = setup('22:00');
  assert.strictEqual(at('22:59'), 'manual');
  assert.strictEqual(at('23:00'), 'sleep');
  assert.strictEqual(at('07:59', {}, 13), 'sleep');
  assert.strictEqual(at('08:00', {}, 13), 'manual');
});

test('a manual mode chosen at night is kept', () => {
  const { at } = setup('23:30');
  assert.strictEqual(at('23:30'), 'sleep');
  assert.strictEqual(at('23:40', { 4: 'purify' }), 'purify');
  assert.strictEqual(at('23:50'), 'purify');
});

test('rising humidity starts Smart Laundry, then restores the previous mode', () => {
  const { at } = setup('12:00', { 4: 'purify' });
  assert.strictEqual(at('12:00'), 'purify');
  assert.strictEqual(at('12:10', { 16: 59 }), 'purify');
  assert.strictEqual(at('12:15', { 16: 60 }), 'laundry');
  assert.strictEqual(at('13:00', { 16: 56 }), 'laundry');
  assert.strictEqual(at('13:30', { 16: 55 }), 'purify');
});

test('a slow rise does not trigger', () => {
  const { at } = setup('12:00');
  at('12:00');
  at('12:40', { 16: 57 });
  at('13:20', { 16: 59 });
  assert.strictEqual(at('14:00', { 16: 61 }), 'manual');
});

test('a sudden rise after a long stable period triggers', () => {
  const { at } = setup('09:00');
  at('09:00');
  assert.strictEqual(at('15:00', { 16: 62 }), 'laundry');
});

test('no Smart Laundry below the target, at night, or past the time limit', () => {
  const low = setup('12:00', { 16: 40 });
  low.at('12:00');
  assert.strictEqual(low.at('12:05', { 16: 48 }), 'manual');

  const night = setup('23:30');
  night.at('23:30');
  assert.strictEqual(night.at('23:40', { 16: 75 }), 'sleep');

  const long = setup('09:00');
  long.at('09:00');
  assert.strictEqual(long.at('09:10', { 16: 70 }), 'laundry');
  assert.strictEqual(long.at('15:10'), 'manual');
});

test('a unit that is off stays off unless turnOn is set', () => {
  const off = setup('23:00', { 1: false });
  off.at('23:00');
  assert.deepStrictEqual(off.link.sent, []);
  assert.strictEqual(off.at('23:30', { 1: true }), 'sleep');

  const allowed = setup('23:00', { 1: false }, { turnOn: true });
  allowed.at('23:00');
  assert.deepStrictEqual(allowed.link.sent, [{ 1: true, 4: 'sleep' }]);
});
