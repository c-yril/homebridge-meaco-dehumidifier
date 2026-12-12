'use strict';

// A minimal Tuya LAN device for protocols 3.4 and 3.5, plus a raw frame builder.

const net = require('node:net');
const crypto = require('node:crypto');
const { MessageParser } = require('tuyapi/lib/message-parser');

const zeros = Buffer.alloc(4);

/** A 6699 (protocol 3.5) frame. */
function frame35(key, command, sequence, plain) {
  const head = Buffer.alloc(18);
  head.writeUInt32BE(0x6699, 0);
  head.writeUInt32BE(sequence, 6);
  head.writeUInt32BE(command, 10);
  head.writeUInt32BE(plain.length + 28, 14);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-128-gcm', key, iv).setAAD(head.subarray(4));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([head, iv, body, cipher.getAuthTag(), Buffer.from('00009966', 'hex')]);
}

function read35(key, frame) {
  const decipher = crypto.createDecipheriv('aes-128-gcm', key, frame.subarray(18, 30));
  decipher.setAAD(frame.subarray(4, 18));
  decipher.setAuthTag(frame.subarray(-20, -4));
  const plain = Buffer.concat([decipher.update(frame.subarray(30, -20)), decipher.final()]);
  return { command: frame.readUInt32BE(10), sequence: frame.readUInt32BE(6), plain };
}

function listen(t, onConnection) {
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    onConnection(socket);
  });
  t.after(() => {
    sockets.forEach((s) => s.destroy());
    server.close();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

/** A device that negotiates a session key and answers status queries. */
function fakeDevice(t, { version, key, dps }) {
  return listen(t, (socket) => {
    const parser = new MessageParser({ key, version });
    const suffix = version === '3.5' ? '00009966' : '0000aa55';
    let session = null;
    let local;
    const remote = crypto.randomBytes(16);

    const send = (command, sequence, data) => {
      if (version === '3.5') {
        socket.write(frame35(session ?? key, command, sequence, Buffer.concat([zeros, data])));
      } else {
        socket.write(parser.encode({ data, commandByte: command, sequenceN: sequence, encrypted: true }));
      }
    };

    const handle = (frame) => {
      let message;
      if (version === '3.5') {
        message = read35(session ?? key, frame);
      } else {
        const [packet] = parser.parse(frame);
        message = { command: packet.commandByte, sequence: packet.sequenceN, plain: packet.payload };
      }

      if (message.command === 3) {
        local = Buffer.from(message.plain);
        const proof = crypto.createHmac('sha256', key).update(local).digest();
        send(4, message.sequence, Buffer.concat([remote, proof]));
      } else if (message.command === 5) {
        const mixed = Buffer.from(local.map((byte, i) => byte ^ remote[i]));
        const cipher = version === '3.5'
          ? crypto.createCipheriv('aes-128-gcm', key, local.subarray(0, 12))
          : crypto.createCipheriv('aes-128-ecb', key, null).setAutoPadding(false);
        session = cipher.update(mixed);
        parser.cipher.setSessionKey(session);
      } else if (message.command === 16) {
        send(16, message.sequence, Buffer.from(JSON.stringify({ dps })));
      }
    };

    socket.on('data', (data) => {
      try {
        // Frames can arrive together, and the key changes between them.
        for (let rest = data; rest.length;) {
          const end = rest.indexOf(suffix, 0, 'hex') + 4;
          if (end < 4) break;
          handle(rest.subarray(0, end));
          rest = rest.subarray(end);
        }
      } catch {
        socket.destroy(); // A client speaking another protocol version.
      }
    });
  });
}

module.exports = { fakeDevice, frame35, listen };
