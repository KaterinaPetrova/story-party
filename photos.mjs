import { GameError } from './game.mjs';

const prefix = 'data:image/jpeg;base64,';
const maxBytes = 240 * 1024;
const invalid = 'Не удалось прочитать JPEG. Попробуйте выбрать фотографию ещё раз.';

function verify(ok, message = invalid) {
  if (!ok) throw new GameError(message);
}

// Accept only self-contained 8-bit JPEGs, with no EXIF, comments, thumbnails,
// trailing payloads or unknown application segments. Inspect the complete
// marker stream without expanding untrusted compressed pixels in the server.
export function readPhoto(value) {
  verify(typeof value === 'string' && value.startsWith(prefix), 'На этот вопрос нужен снимок в формате JPEG.');
  const encoded = value.slice(prefix.length);
  if (encoded.length > maxBytes * 4 / 3) throw new GameError('Снимок должен быть не больше 240 КБ.', 413);
  const bytes = Buffer.from(encoded, 'base64');
  verify(bytes.toString('base64') === encoded && bytes[0] === 255 && bytes[1] === 216);

  const components = new Map(), scanned = new Set(), quant = new Set(), huffman = new Set();
  let i = 2, scans = 0, progressive = false, restart = false;
  while (i < bytes.length) {
    verify(bytes[i++] === 255);
    while (bytes[i] === 255) i++;
    const marker = bytes[i++];
    if (marker === 0xd9) {
      verify(scans && i === bytes.length && scanned.size === components.size);
      return bytes;
    }
    verify(i + 2 <= bytes.length);
    const size = bytes.readUInt16BE(i), end = i + size;
    verify(size >= 2 && end <= bytes.length);
    const part = bytes.subarray(i + 2, end);
    const n = part.length;
    i = end;
    switch (marker) {
      case 0xe0: // JFIF, no embedded thumbnail
        verify(i === 20 && n === 14 && part.toString('latin1', 0, 5) === 'JFIF\0' &&
          part[5] === 1 && part[6] <= 2 && part[7] <= 2 && !part[12] && !part[13]);
        break;
      case 0xdb: // Quantization tables
        verify(n && n % 65 === 0);
        for (let j = 0; j < n; j += 65) {
          verify(part[j] <= 3 && !part.subarray(j + 1, j + 65).includes(0));
          quant.add(part[j]);
        }
        break;
      case 0xc4: // Huffman tables
        verify(n > 0);
        for (let j = 0; j < n;) {
          const table = part[j++];
          verify(!(table & 0xec) && j + 16 <= n);
          let count = 0, available = 1;
          for (let k = 0; k < 16; k++) {
            available = available * 2 - part[j];
            verify(available > 0);
            count += part[j++];
          }
          verify(count > 0 && count <= 256 && j + count <= n);
          j += count;
          huffman.add(table);
        }
        break;
      case 0xc0: // Baseline
      case 0xc2: { // Progressive
        verify(!components.size && n >= 9 && part[0] === 8);
        progressive = marker === 0xc2;
        const height = part.readUInt16BE(1), width = part.readUInt16BE(3);
        verify(width && height && width <= 1600 && height <= 1600, 'Максимальный размер снимка 1600 × 1600.');
        verify([1, 3].includes(part[5]) && n === 6 + 3 * part[5]);
        for (let j = 6; j < n; j += 3) {
          verify(!components.has(part[j]) && [0x11, 0x12, 0x21, 0x22].includes(part[j + 1]));
          components.set(part[j], part[j + 2]);
        }
        break;
      }
      case 0xdd: // Restart interval
        verify(n === 2);
        restart = !!part.readUInt16BE();
        break;
      case 0xda: { // Scan header, followed by byte-stuffed entropy data
        verify(++scans <= 32 && part[0] > 0 && part[0] <= components.size && n === 4 + 2 * part[0]);
        const start = part[n - 3], stop = part[n - 2];
        verify(progressive ? (start <= stop && stop <= 63) : (start === 0 && stop === 63 && part[n - 1] === 0));
        const ids = new Set();
        for (let j = 1; j < n - 3; j += 2) {
          const channel = part[j], table = part[j + 1];
          verify(!ids.has(channel) && quant.has(components.get(channel)));
          verify(start || huffman.has(table >> 4));
          verify(!stop || huffman.has(0x10 | (table & 15)));
          ids.add(channel);
          scanned.add(channel);
        }
        const data = i;
        while (i < bytes.length) {
          if (bytes[i] !== 255) { i++; continue; }
          const next = bytes[i + 1];
          if (next === 0 || (restart && next >= 0xd0 && next <= 0xd7)) i += 2;
          else break;
        }
        verify(i > data);
        break;
      }
      default:
        throw new GameError('Уберите метаданные или выберите другое фото.');
    }
  }
  throw new GameError(invalid);
}
