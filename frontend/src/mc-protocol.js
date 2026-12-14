/**
 * Browser-compatible Minecraft 1.16.5 (Protocol 754) binary WebSocket client.
 * Communicates with flying-squid via the WebSocket-to-TCP binary stream proxy.
 */

const PROTOCOL_VERSION_1_16_5 = 754;

export const STATE = {
  HANDSHAKE: 0,
  STATUS: 1,
  LOGIN: 2,
  PLAY: 3
};

class BinaryBufferReader {
  constructor(uint8Array) {
    this.buf = uint8Array;
    this.view = new DataView(uint8Array.buffer, uint8Array.byteOffset, uint8Array.byteLength);
    this.offset = 0;
    this.decoder = new TextDecoder('utf-8');
  }

  get remaining() {
    return this.buf.length - this.offset;
  }

  readByte() {
    return this.view.getInt8(this.offset++);
  }

  readUByte() {
    return this.view.getUint8(this.offset++);
  }

  readBoolean() {
    return this.readUByte() !== 0;
  }

  readShort() {
    const val = this.view.getInt16(this.offset, false);
    this.offset += 2;
    return val;
  }

  readInt() {
    const val = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return val;
  }

  readFloat() {
    const val = this.view.getFloat32(this.offset, false);
    this.offset += 4;
    return val;
  }

  readDouble() {
    const val = this.view.getFloat64(this.offset, false);
    this.offset += 8;
    return val;
  }

  readBytes(len) {
    const slice = this.buf.subarray(this.offset, this.offset + len);
    this.offset += len;
    return slice;
  }

  readVarInt() {
    let numRead = 0;
    let result = 0;
    let read;
    do {
      if (this.offset >= this.buf.length) {
        throw new RangeError('Incomplete VarInt');
      }
      read = this.buf[this.offset++];
      const value = read & 0x7f;
      result |= value << (7 * numRead);
      numRead++;
      if (numRead > 5) {
        throw new Error('VarInt is too big');
      }
    } while ((read & 0x80) !== 0);
    return result;
  }

  readString() {
    const length = this.readVarInt();
    const bytes = this.readBytes(length);
    return this.decoder.decode(bytes);
  }

  readPosition() {
    const high = BigInt(this.view.getUint32(this.offset, false));
    const low = BigInt(this.view.getUint32(this.offset + 4, false));
    this.offset += 8;
    const val = (high << 32n) | low;
    let x = Number(val >> 38n);
    let y = Number(val & 0xfffn);
    let z = Number((val << 26n) >> 38n);
    if (x >= 1 << 25) x -= 1 << 26;
    if (y >= 1 << 11) y -= 1 << 12;
    if (z >= 1 << 25) z -= 1 << 26;
    return { x, y, z };
  }
}

export class BinaryBufferWriter {
  constructor() {
    this.chunks = [];
    this.encoder = new TextEncoder();
  }

  writeByte(val) {
    const b = new Uint8Array(1);
    b[0] = val & 0xff;
    this.chunks.push(b);
    return this;
  }

  writeBoolean(val) {
    return this.writeByte(val ? 1 : 0);
  }

  writeShort(val) {
    const buf = new ArrayBuffer(2);
    new DataView(buf).setInt16(0, val, false);
    this.chunks.push(new Uint8Array(buf));
    return this;
  }

  writeUShort(val) {
    const buf = new ArrayBuffer(2);
    new DataView(buf).setUint16(0, val, false);
    this.chunks.push(new Uint8Array(buf));
    return this;
  }

  writeInt(val) {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setInt32(0, val, false);
    this.chunks.push(new Uint8Array(buf));
    return this;
  }

  writeFloat(val) {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setFloat32(0, val, false);
    this.chunks.push(new Uint8Array(buf));
    return this;
  }

  writeDouble(val) {
    const buf = new ArrayBuffer(8);
    new DataView(buf).setFloat64(0, val, false);
    this.chunks.push(new Uint8Array(buf));
    return this;
  }

  writeBytes(uint8Array) {
    this.chunks.push(uint8Array);
    return this;
  }

  writeVarInt(value) {
    let val = value >>> 0;
    const bytes = [];
    while (true) {
      if ((val & ~0x7f) === 0) {
        bytes.push(val);
        break;
      }
      bytes.push((val & 0x7f) | 0x80);
      val >>>= 7;
    }
    this.chunks.push(new Uint8Array(bytes));
    return this;
  }

  writeString(str) {
    const encoded = this.encoder.encode(str);
    this.writeVarInt(encoded.length);
    this.chunks.push(encoded);
    return this;
  }

  writePosition(x, y, z) {
    const bx = BigInt(Math.floor(x)) & 0x3ffffffn;
    const bz = BigInt(Math.floor(z)) & 0x3ffffffn;
    const by = BigInt(Math.floor(y)) & 0xfffn;
    const packed = (bx << 38n) | (bz << 12n) | by;
    const buf = new ArrayBuffer(8);
    const view = new DataView(buf);
    view.setUint32(0, Number((packed >> 32n) & 0xffffffffn), false);
    view.setUint32(4, Number(packed & 0xffffffffn), false);
    this.chunks.push(new Uint8Array(buf));
    return this;
  }

  toUint8Array() {
    let totalLen = 0;
    for (const c of this.chunks) totalLen += c.length;
    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }
}

function concatUint8(a, b) {
  const res = new Uint8Array(a.length + b.length);
  res.set(a, 0);
  res.set(b, a.length);
  return res;
}

function tryReadVarInt(buf, startOffset = 0) {
  let numRead = 0;
  let result = 0;
  let offset = startOffset;
  while (offset < buf.length) {
    const read = buf[offset++];
    result |= (read & 0x7f) << (7 * numRead);
    numRead++;
    if (numRead > 5) throw new Error('VarInt too large');
    if ((read & 0x80) === 0) {
      return { value: result, bytesRead: numRead };
    }
  }
  return null; // Incomplete VarInt
}

export class MinecraftWebClient {
  constructor() {
    this.ws = null;
    this.state = STATE.HANDSHAKE;
    this.compressionThreshold = -1;
    this.rxBuffer = new Uint8Array(0);
    this.username = 'Player';
    this.handlers = {};
    this.lastKeepAliveAt = Date.now();
  }

  on(event, fn) {
    if (!this.handlers[event]) this.handlers[event] = [];
    this.handlers[event].push(fn);
  }

  emit(event, data) {
    const list = this.handlers[event];
    if (list) {
      for (const fn of list) fn(data);
    }
  }

  connect(proxyUrl, username = 'Player') {
    this.disconnect();
    this.username = username;
    this.state = STATE.HANDSHAKE;
    this.compressionThreshold = -1;
    this.rxBuffer = new Uint8Array(0);

    this.ws = new WebSocket(proxyUrl);
    this.ws.binaryType = 'arraybuffer';

    this.ws.onopen = () => {
      this.emit('ws_open');
      this.sendHandshakeAndLogin();
    };

    this.ws.onmessage = async (event) => {
      const chunk = new Uint8Array(event.data);
      this.rxBuffer = concatUint8(this.rxBuffer, chunk);
      await this.processPackets();
    };

    this.ws.onclose = (ev) => {
      this.emit('close', { code: ev.code, reason: ev.reason });
    };

    this.ws.onerror = (err) => {
      this.emit('error', err);
    };
  }

  disconnect() {
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client disconnect');
      } catch (_) {}
      this.ws = null;
    }
  }

  sendPacket(packetId, payloadWriter) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const inner = new BinaryBufferWriter();
    inner.writeVarInt(packetId);
    if (payloadWriter) {
      inner.writeBytes(payloadWriter.toUint8Array());
    }
    const innerBytes = inner.toUint8Array();

    const frame = new BinaryBufferWriter();
    if (this.compressionThreshold >= 0) {
      // Uncompressed format when compression is enabled: [totalLen][dataLen=0][packetId+payload]
      const uncompressedDataLen = new BinaryBufferWriter().writeVarInt(0).toUint8Array();
      frame.writeVarInt(uncompressedDataLen.length + innerBytes.length);
      frame.writeBytes(uncompressedDataLen);
      frame.writeBytes(innerBytes);
    } else {
      frame.writeVarInt(innerBytes.length);
      frame.writeBytes(innerBytes);
    }

    this.ws.send(frame.toUint8Array());
  }

  sendHandshakeAndLogin() {
    // 1. Handshake packet (0x00)
    const handshake = new BinaryBufferWriter()
      .writeVarInt(PROTOCOL_VERSION_1_16_5)
      .writeString('127.0.0.1')
      .writeUShort(25565)
      .writeVarInt(STATE.LOGIN);
    this.sendPacket(0x00, handshake);

    this.state = STATE.LOGIN;

    // 2. Login Start packet (0x00)
    const loginStart = new BinaryBufferWriter().writeString(this.username);
    this.sendPacket(0x00, loginStart);
  }

  async decompressZlib(compressedBytes) {
    if (typeof DecompressionStream !== 'undefined') {
      const ds = new DecompressionStream('deflate');
      const writer = ds.writable.getWriter();
      writer.write(compressedBytes);
      writer.close();
      const response = new Response(ds.readable);
      const ab = await response.arrayBuffer();
      return new Uint8Array(ab);
    }
    throw new Error('DecompressionStream not supported in this browser');
  }

  async processPackets() {
    while (this.rxBuffer.length > 0) {
      const lengthInfo = tryReadVarInt(this.rxBuffer, 0);
      if (!lengthInfo) break;

      const totalPacketSize = lengthInfo.bytesRead + lengthInfo.value;
      if (this.rxBuffer.length < totalPacketSize) break;

      const rawPacket = this.rxBuffer.subarray(lengthInfo.bytesRead, totalPacketSize);
      this.rxBuffer = this.rxBuffer.subarray(totalPacketSize);

      try {
        let payload = rawPacket;
        if (this.compressionThreshold >= 0) {
          const dataLenInfo = tryReadVarInt(rawPacket, 0);
          if (!dataLenInfo) continue;
          if (dataLenInfo.value === 0) {
            payload = rawPacket.subarray(dataLenInfo.bytesRead);
          } else {
            const compressed = rawPacket.subarray(dataLenInfo.bytesRead);
            payload = await this.decompressZlib(compressed);
          }
        }

        const reader = new BinaryBufferReader(payload);
        const packetId = reader.readVarInt();
        this.handlePacket(packetId, reader);
      } catch (err) {
        console.warn('[MC Protocol] Error parsing packet:', err.message);
      }
    }
  }

  handlePacket(packetId, reader) {
    if (this.state === STATE.LOGIN) {
      switch (packetId) {
        case 0x00: {
          // Disconnect (Login)
          const reasonJson = reader.readString();
          this.emit('disconnect', this.extractTextFromChatJson(reasonJson));
          break;
        }
        case 0x02: {
          // Login Success (UUID 16 bytes + Username String in 1.16.5)
          reader.readBytes(16);
          const serverUsername = reader.readString();
          this.state = STATE.PLAY;
          this.emit('login_success', { username: serverUsername });
          break;
        }
        case 0x03: {
          // Set Compression
          this.compressionThreshold = reader.readVarInt();
          break;
        }
        case 0x04: {
          // Login Plugin Request -> Reply unsuccessful
          const msgId = reader.readVarInt();
          const resp = new BinaryBufferWriter().writeVarInt(msgId).writeBoolean(false);
          this.sendPacket(0x02, resp);
          break;
        }
      }
      return;
    }

    if (this.state === STATE.PLAY) {
      switch (packetId) {
        case 0x0e: {
          // Chat Message
          const jsonStr = reader.readString();
          this.emit('chat', this.extractTextFromChatJson(jsonStr));
          break;
        }
        case 0x19: {
          // Disconnect (Play)
          const reasonJson = reader.readString();
          this.emit('disconnect', this.extractTextFromChatJson(reasonJson));
          break;
        }
        case 0x1f: {
          // Keep Alive (Clientbound) -> Echo 8 bytes back via 0x10
          const keepAliveBytes = reader.readBytes(8);
          const now = Date.now();
          const pingMs = Math.min(999, Math.max(1, now - this.lastKeepAliveAt));
          this.lastKeepAliveAt = now;
          const reply = new BinaryBufferWriter().writeBytes(keepAliveBytes);
          this.sendPacket(0x10, reply);
          this.emit('keep_alive', { pingMs });
          break;
        }
        case 0x20: {
          // Chunk Data
          const chunkX = reader.readInt();
          const chunkZ = reader.readInt();
          const fullChunk = reader.readBoolean();
          this.emit('chunk_data', { chunkX, chunkZ, fullChunk });
          break;
        }
        case 0x24: {
          // Join Game
          const entityId = reader.readInt();
          this.sendClientSettings();
          this.emit('join_game', { entityId });
          break;
        }
        case 0x34: {
          // Player Position And Look
          const x = reader.readDouble();
          const y = reader.readDouble();
          const z = reader.readDouble();
          const yaw = reader.readFloat();
          const pitch = reader.readFloat();
          const flags = reader.readByte();
          const teleportId = reader.readVarInt();

          // Confirm teleport (0x00)
          const confirm = new BinaryBufferWriter().writeVarInt(teleportId);
          this.sendPacket(0x00, confirm);

          this.emit('position', { x, y, z, yaw, pitch, flags });
          break;
        }
        case 0x0b: {
          // Block Change
          const pos = reader.readPosition();
          const blockStateId = reader.readVarInt();
          this.emit('block_change', { ...pos, blockStateId });
          break;
        }
      }
    }
  }

  sendClientSettings() {
    const writer = new BinaryBufferWriter()
      .writeString('en_US')
      .writeByte(6)      // view distance
      .writeVarInt(0)    // chat mode: enabled
      .writeBoolean(true) // chat colors
      .writeByte(0x7f)   // displayed skin parts (all enabled)
      .writeVarInt(1);   // main hand: right
    this.sendPacket(0x05, writer);
  }

  sendChatMessage(message) {
    if (this.state !== STATE.PLAY || !message) return;
    const writer = new BinaryBufferWriter().writeString(message.slice(0, 256));
    this.sendPacket(0x03, writer);
  }

  sendPositionAndRotation(x, y, z, yawDeg, pitchDeg, onGround = true) {
    if (this.state !== STATE.PLAY) return;
    const writer = new BinaryBufferWriter()
      .writeDouble(x)
      .writeDouble(y)
      .writeDouble(z)
      .writeFloat(yawDeg)
      .writeFloat(pitchDeg)
      .writeBoolean(onGround);
    this.sendPacket(0x13, writer);
  }

  sendBlockBreak(x, y, z, face = 1) {
    if (this.state !== STATE.PLAY) return;
    // Creative mode instant break: status = 0 (started digging)
    const startWriter = new BinaryBufferWriter()
      .writeVarInt(0)
      .writePosition(x, y, z)
      .writeByte(face);
    this.sendPacket(0x1b, startWriter);
  }

  sendBlockPlace(x, y, z, face = 1) {
    if (this.state !== STATE.PLAY) return;
    const writer = new BinaryBufferWriter()
      .writeVarInt(0) // Main hand
      .writePosition(x, y, z)
      .writeVarInt(face)
      .writeFloat(0.5)
      .writeFloat(0.5)
      .writeFloat(0.5)
      .writeBoolean(false);
    this.sendPacket(0x2e, writer);
  }

  sendHeldItem(slotIndex) {
    if (this.state !== STATE.PLAY) return;
    const writer = new BinaryBufferWriter().writeShort(slotIndex);
    this.sendPacket(0x25, writer);
  }

  extractTextFromChatJson(raw) {
    try {
      const obj = JSON.parse(raw);
      if (typeof obj === 'string') return obj;
      let text = obj.text || '';
      if (obj.translate) {
        text += obj.translate;
        if (Array.isArray(obj.with)) {
          text += ' ' + obj.with.map((w) => (typeof w === 'string' ? w : w.text || '')).join(' ');
        }
      }
      if (Array.isArray(obj.extra)) {
        text += obj.extra.map((e) => (typeof e === 'string' ? e : e.text || '')).join('');
      }
      return text.trim() || raw;
    } catch {
      return raw;
    }
  }
}
