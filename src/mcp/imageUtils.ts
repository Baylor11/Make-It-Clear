import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';

export interface ImageMetadata {
  mimeType: 'image/png' | 'image/jpeg';
  ext: 'png' | 'jpg';
  width: number;
  height: number;
  sha256: string;
  imageVersion: string;
  byteLength: number;
}

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MiB

/**
 * Inspects raw PNG or JPEG bytes and extracts verified dimensions without native binaries.
 * Enforces the 20 MiB single-image file size boundary.
 */
export function inspectImageBuffer(buf: Buffer): ImageMetadata {
  if (buf.length === 0) {
    throw new Error('Image file is empty.');
  }
  if (buf.length > MAX_IMAGE_BYTES) {
    throw new Error(
      `Image file exceeds maximum allowed size (${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)} MiB).`
    );
  }

  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const imageVersion = `img_${sha256.slice(0, 12)}`;

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a &&
    buf.toString('ascii', 12, 16) === 'IHDR'
  ) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width < 1 || height < 1) {
      throw new Error('Invalid PNG dimensions.');
    }
    return {
      mimeType: 'image/png',
      ext: 'png',
      width,
      height,
      sha256,
      imageVersion,
      byteLength: buf.length,
    };
  }

  // JPEG signature: FF D8 FF
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let offset = 2;
    while (offset + 4 <= buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (offset < buf.length && buf[offset] === 0xff) {
        offset++;
      }
      if (offset >= buf.length) break;
      const marker = buf[offset++];

      if (marker === 0xd9 || marker === 0xda) {
        break;
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }

      if (offset + 2 > buf.length) break;
      const segmentLength = buf.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > buf.length) {
        break;
      }

      // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);

      if (isSof && segmentLength >= 7) {
        const height = buf.readUInt16BE(offset + 3);
        const width = buf.readUInt16BE(offset + 5);
        if (width < 1 || height < 1) {
          throw new Error('Invalid JPEG dimensions.');
        }
        return {
          mimeType: 'image/jpeg',
          ext: 'jpg',
          width,
          height,
          sha256,
          imageVersion,
          byteLength: buf.length,
        };
      }

      offset += segmentLength;
    }
    throw new Error('Could not parse JPEG dimensions (missing SOF marker).');
  }

  throw new Error('Unsupported image format. Only PNG and JPEG images (up to 20 MiB) are supported.');
}

export function readAndInspectImageFile(filePath: string): {
  buffer: Buffer;
  meta: ImageMetadata;
} {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    throw new Error(`Image file not found or unreadable: ${filePath}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Path is not a regular file: ${filePath}`);
  }
  if (stat.size > MAX_IMAGE_BYTES) {
    throw new Error(
      `Image file exceeds ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)} MiB limit.`
    );
  }
  const buffer = fs.readFileSync(filePath);
  const meta = inspectImageBuffer(buffer);
  return { buffer, meta };
}

// --- Pure-Node PNG encoder for the 1200x800 three-blue-bars test sample ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Generates a deterministic 1200x800 white-background PNG with three blue rectangles
 * centered at (300, 400), (600, 400), and (900, 400).
 */
export function generateThreeBlueBarsPng(): Buffer {
  const width = 1200;
  const height = 800;
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height, 255);

  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
  }

  const bars = [
    { cx: 300, cy: 400, w: 160, h: 440 },
    { cx: 600, cy: 400, w: 160, h: 440 },
    { cx: 900, cy: 400, w: 160, h: 440 },
  ];

  for (const bar of bars) {
    const x1 = bar.cx - Math.floor(bar.w / 2);
    const x2 = bar.cx + Math.floor(bar.w / 2);
    const y1 = bar.cy - Math.floor(bar.h / 2);
    const y2 = bar.cy + Math.floor(bar.h / 2);
    for (let y = y1; y < y2; y++) {
      const rowStart = y * stride + 1;
      for (let x = x1; x < x2; x++) {
        const isBorder = x - x1 < 4 || x2 - 1 - x < 4 || y - y1 < 4 || y2 - 1 - y < 4;
        const idx = rowStart + x * 3;
        if (isBorder) {
          raw[idx] = 0x1d;
          raw[idx + 1] = 0x4e;
          raw[idx + 2] = 0xd8;
        } else {
          raw[idx] = 0x25;
          raw[idx + 1] = 0x63;
          raw[idx + 2] = 0xeb;
        }
      }
    }
  }

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 6 });

  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}
