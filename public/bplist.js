/**
 * Binary Property List (bplist00) parser for the browser.
 * Parses Apple binary plists from an ArrayBuffer.
 * Returns UID objects as { UID: number } to distinguish from plain integers.
 */
const BPList = (() => {
  const EPOCH = 978307200000; // 2001-01-01 in ms since Unix epoch

  function readUIntBE(view, offset, length) {
    // Read big-endian unsigned int up to 4 bytes (safe for 32-bit)
    let val = 0;
    for (let i = 0; i < length; i++) {
      val = (val * 256) + view.getUint8(offset + i);
    }
    return val;
  }

  function readUInt64BE(view, offset) {
    // JS can't do 64-bit ints precisely, but plist sizes rarely exceed 32-bit
    const hi = view.getUint32(offset, false);
    const lo = view.getUint32(offset + 4, false);
    return hi * 0x100000000 + lo;
  }

  function parse(arrayBuffer) {
    const buf = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);

    // Check magic
    const magic = String.fromCharCode(...buf.slice(0, 6));
    if (magic !== 'bplist') {
      throw new Error('Not a binary plist file');
    }

    const len = buf.length;

    // Trailer: last 32 bytes
    const trailerOffset = len - 32;
    const offsetSize = view.getUint8(trailerOffset + 6);
    const objectRefSize = view.getUint8(trailerOffset + 7);
    const numObjects = readUInt64BE(view, trailerOffset + 8);
    const topObject = readUInt64BE(view, trailerOffset + 16);
    const offsetTableOffset = readUInt64BE(view, trailerOffset + 24);

    // Build offset table
    const offsets = [];
    for (let i = 0; i < numObjects; i++) {
      offsets[i] = readUIntBE(view, offsetTableOffset + i * offsetSize, offsetSize);
    }

    // Cache parsed objects to avoid re-parsing
    const cache = new Array(numObjects);
    const parsing = new Set(); // cycle detection

    function parseObject(index) {
      if (index in cache) return cache[index];
      if (parsing.has(index)) return { UID: index }; // break cycles
      parsing.add(index);

      const offset = offsets[index];
      const typeByte = view.getUint8(offset);
      const objType = (typeByte & 0xF0) >> 4;
      const objInfo = typeByte & 0x0F;

      let result;

      switch (objType) {
        case 0x0: // null/bool/fill
          if (objInfo === 0x00) result = null;
          else if (objInfo === 0x08) result = false;
          else if (objInfo === 0x09) result = true;
          else if (objInfo === 0x0F) result = null; // fill
          else result = null;
          break;

        case 0x1: // int
          result = readInt(offset, objInfo);
          break;

        case 0x2: // real
          result = readReal(offset, objInfo);
          break;

        case 0x3: // date
          result = readDate(offset);
          break;

        case 0x4: // data (binary)
          result = readData(offset, objInfo);
          break;

        case 0x5: // ASCII string
          result = readString(offset, objInfo, false);
          break;

        case 0x6: // UTF-16 string
          result = readString(offset, objInfo, true);
          break;

        case 0x8: // UID
          result = readUID(offset, objInfo);
          break;

        case 0xA: // array
          result = readArray(offset, objInfo);
          break;

        case 0xD: // dict
          result = readDict(offset, objInfo);
          break;

        default:
          result = null;
      }

      cache[index] = result;
      parsing.delete(index);
      return result;
    }

    function readSizedLength(offset, objInfo) {
      // If objInfo == 0xF, the next byte encodes the size int
      if (objInfo !== 0x0F) return { length: objInfo, dataOffset: offset + 1 };
      const sizeType = view.getUint8(offset + 1);
      const sizeInfo = sizeType & 0x0F;
      const sizeLen = 1 << sizeInfo;
      const length = readUIntBE(view, offset + 2, sizeLen);
      return { length, dataOffset: offset + 2 + sizeLen };
    }

    function readInt(offset, objInfo) {
      const byteCount = 1 << objInfo;
      if (byteCount === 1) return view.getUint8(offset + 1);
      if (byteCount === 2) return view.getUint16(offset + 1, false);
      if (byteCount === 4) return view.getInt32(offset + 1, false);
      if (byteCount === 8) {
        // Handle signed 64-bit
        const hi = view.getInt32(offset + 1, false);
        const lo = view.getUint32(offset + 5, false);
        return hi * 0x100000000 + lo;
      }
      return readUIntBE(view, offset + 1, byteCount);
    }

    function readReal(offset, objInfo) {
      const byteCount = 1 << objInfo;
      if (byteCount === 4) return view.getFloat32(offset + 1, false);
      if (byteCount === 8) return view.getFloat64(offset + 1, false);
      return 0;
    }

    function readDate(offset) {
      const ts = view.getFloat64(offset + 1, false);
      return new Date(EPOCH + ts * 1000);
    }

    function readData(offset, objInfo) {
      const { length, dataOffset } = readSizedLength(offset, objInfo);
      return new Uint8Array(arrayBuffer, dataOffset, length);
    }

    function readString(offset, objInfo, isUtf16) {
      const { length, dataOffset } = readSizedLength(offset, objInfo);
      if (isUtf16) {
        const charCount = length;
        const chars = [];
        for (let i = 0; i < charCount; i++) {
          chars.push(view.getUint16(dataOffset + i * 2, false));
        }
        return String.fromCharCode(...chars);
      } else {
        const bytes = buf.slice(dataOffset, dataOffset + length);
        return new TextDecoder('ascii').decode(bytes);
      }
    }

    function readUID(offset, objInfo) {
      const byteCount = objInfo + 1;
      const val = readUIntBE(view, offset + 1, byteCount);
      return { UID: val };
    }

    function readRef(offset) {
      return readUIntBE(view, offset, objectRefSize);
    }

    function readArray(offset, objInfo) {
      const { length, dataOffset } = readSizedLength(offset, objInfo);
      const arr = [];
      for (let i = 0; i < length; i++) {
        const ref = readRef(dataOffset + i * objectRefSize);
        arr.push(parseObject(ref));
      }
      return arr;
    }

    function readDict(offset, objInfo) {
      const { length, dataOffset } = readSizedLength(offset, objInfo);
      const dict = {};
      const keysStart = dataOffset;
      const valsStart = dataOffset + length * objectRefSize;
      for (let i = 0; i < length; i++) {
        const keyRef = readRef(keysStart + i * objectRefSize);
        const valRef = readRef(valsStart + i * objectRefSize);
        const key = parseObject(keyRef);
        dict[key] = parseObject(valRef);
      }
      return dict;
    }

    return parseObject(topObject);
  }

  return { parse };
})();
