'use strict';

// Guards around tuyapi 7.7.1, which trusts whatever arrives on the socket. Both
// guards patch internals, so package.json pins that exact version.

// Command bytes of LAN broadcasts. tuyapi skips the 3.4 HMAC check for them.
const DISCOVERY_COMMANDS = new Set([0, 19, 35]);

/**
 * Stops unauthenticated packets from being read as device data, and stops a
 * malformed packet from crashing Homebridge. Returns the same device.
 */
function harden(device) {
  const { parser } = device.device;

  // The original falls back to parsing the bytes as plain JSON when they do not
  // decrypt, so a host without the local key could report any state.
  parser.getPayload = (data, version) => {
    if (data.length === 0) return false;
    let payload;
    try {
      payload = parser.cipher.decrypt(data, version);
    } catch {
      return data;
    }
    return version === '3.5' && payload.length === 0 ? false : payload;
  };

  const handle = device._packetHandler;
  device._packetHandler = (packet) => {
    if (DISCOVERY_COMMANDS.has(packet.commandByte)) return;
    // tuyapi calls this from a socket listener with no try/catch.
    try {
      handle.call(device, packet);
    } catch (error) {
      device.emit('error', error);
    }
  };

  return device;
}

/**
 * The data points of a status message, or null if it is not one. An empty set is
 * what our own status query carries, so a host echoing it back is not a device.
 */
function readDps(payload) {
  const dps = payload?.dps;
  if (!dps || typeof dps !== 'object' || Array.isArray(dps) || Buffer.isBuffer(dps)) return null;
  return Object.keys(dps).length ? dps : null;
}

module.exports = { harden, readDps };
