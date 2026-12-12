'use strict';

// Lists Tuya devices announcing themselves on the LAN, to pre-fill the setup
// screen. Broadcasts are not authentic (their key is public), so nothing found
// here is used until the connection test succeeds with the device's own key.

const dgram = require('node:dgram');
const { MessageParser } = require('tuyapi/lib/message-parser');
const { UDP_KEY } = require('tuyapi/lib/config');

const PORTS = [6666, 6667];
const VERSIONS = ['3.3', '3.4', '3.5'];

function readBroadcast(message) {
  try {
    const parser = new MessageParser({ key: UDP_KEY, version: '3.3' });
    const { gwId, version } = parser.parse(message)[0].payload;
    if (typeof gwId !== 'string' || !/^[A-Za-z0-9]{10,40}$/.test(gwId)) return null;
    return { id: gwId, version: VERSIONS.includes(version) ? version : 'auto' };
  } catch {
    return null;
  }
}

/** Resolves to [{ id, ip, version }] after listening for `timeoutMs`. */
async function scan({ timeoutMs = 8000, ports = PORTS } = {}) {
  const found = new Map();
  const sockets = [];
  let listening = 0;

  await Promise.all(ports.map((port) => new Promise((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sockets.push(socket);
    socket.on('error', () => resolve());
    socket.on('message', (message, sender) => {
      const device = readBroadcast(message);
      if (device && found.size < 100) found.set(device.id, { ...device, ip: sender.address });
    });
    socket.bind(port, () => {
      listening += 1;
      resolve();
    });
  })));

  if (listening) await new Promise((resolve) => setTimeout(resolve, timeoutMs));
  for (const socket of sockets) {
    try {
      socket.close();
    } catch {
      // Already closed after an error.
    }
  }
  if (!listening) throw new Error('Could not listen for devices: the network ports are in use.');
  return [...found.values()];
}

module.exports = { scan };
