export interface ZipFileEntry {
  name: string;
  data: Uint8Array;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosDateTime(date = new Date()): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

/**
 * Pure zero-dependency PKZIP archive builder (STORE method + UTF-8 language encoding flag).
 * Generates universally valid `.zip` Blobs cleanly in the browser.
 */
export function buildZipBytes(entries: ZipFileEntry[], now = new Date()): Uint8Array {
  const encoder = new TextEncoder();
  const { dosTime, dosDate } = getDosDateTime(now);

  const prepared = entries.map((entry) => {
    const nameBytes = encoder.encode(entry.name);
    const crc = computeCrc32(entry.data);
    return {
      nameBytes,
      data: entry.data,
      crc,
      offset: 0,
    };
  });

  let localTotalSize = 0;
  let centralTotalSize = 0;

  for (const item of prepared) {
    item.offset = localTotalSize;
    localTotalSize += 30 + item.nameBytes.length + item.data.length;
    centralTotalSize += 46 + item.nameBytes.length;
  }

  const endRecordSize = 22;
  const out = new Uint8Array(localTotalSize + centralTotalSize + endRecordSize);
  const view = new DataView(out.buffer);

  // Bit 11 (0x0800) = UTF-8 filename flag
  const UTF8_FLAG = 0x0800;

  let ptr = 0;
  for (const item of prepared) {
    // Local file header signature (0x04034b50)
    view.setUint32(ptr, 0x04034b50, true);
    view.setUint16(ptr + 4, 20, true); // version needed: 2.0
    view.setUint16(ptr + 6, UTF8_FLAG, true);
    view.setUint16(ptr + 8, 0, true); // compression method: 0 (STORE)
    view.setUint16(ptr + 10, dosTime, true);
    view.setUint16(ptr + 12, dosDate, true);
    view.setUint32(ptr + 14, item.crc, true);
    view.setUint32(ptr + 18, item.data.length, true);
    view.setUint32(ptr + 22, item.data.length, true);
    view.setUint16(ptr + 26, item.nameBytes.length, true);
    view.setUint16(ptr + 28, 0, true);
    ptr += 30;

    out.set(item.nameBytes, ptr);
    ptr += item.nameBytes.length;

    out.set(item.data, ptr);
    ptr += item.data.length;
  }

  const centralDirStart = ptr;

  for (const item of prepared) {
    // Central directory file header signature (0x02014b50)
    view.setUint32(ptr, 0x02014b50, true);
    view.setUint16(ptr + 4, 20, true); // version made by
    view.setUint16(ptr + 6, 20, true); // version needed
    view.setUint16(ptr + 8, UTF8_FLAG, true);
    view.setUint16(ptr + 10, 0, true); // compression: STORE
    view.setUint16(ptr + 12, dosTime, true);
    view.setUint16(ptr + 14, dosDate, true);
    view.setUint32(ptr + 16, item.crc, true);
    view.setUint32(ptr + 20, item.data.length, true);
    view.setUint32(ptr + 24, item.data.length, true);
    view.setUint16(ptr + 28, item.nameBytes.length, true);
    view.setUint16(ptr + 30, 0, true); // extra len
    view.setUint16(ptr + 32, 0, true); // comment len
    view.setUint16(ptr + 34, 0, true); // disk start
    view.setUint16(ptr + 36, 0, true); // internal attrs
    view.setUint32(ptr + 38, 0, true); // external attrs
    view.setUint32(ptr + 42, item.offset, true);
    ptr += 46;

    out.set(item.nameBytes, ptr);
    ptr += item.nameBytes.length;
  }

  // End of central directory record (0x06054b50)
  view.setUint32(ptr, 0x06054b50, true);
  view.setUint16(ptr + 4, 0, true);
  view.setUint16(ptr + 6, 0, true);
  view.setUint16(ptr + 8, prepared.length, true);
  view.setUint16(ptr + 10, prepared.length, true);
  view.setUint32(ptr + 12, centralTotalSize, true);
  view.setUint32(ptr + 16, centralDirStart, true);
  view.setUint16(ptr + 20, 0, true);

  return out;
}

export async function createZipBlobFromParts(
  parts: Array<{ name: string; content: Blob | string }>
): Promise<Blob> {
  const encoder = new TextEncoder();
  const entries: ZipFileEntry[] = await Promise.all(
    parts.map(async (p) => {
      if (typeof p.content === 'string') {
        return {
          name: p.name,
          data: encoder.encode(p.content),
        };
      }
      const buf = await p.content.arrayBuffer();
      return {
        name: p.name,
        data: new Uint8Array(buf),
      };
    })
  );

  const bytes = buildZipBytes(entries);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
}

export interface ParsedZipEntry {
  name: string;
  data: Uint8Array;
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (compressed.byteLength === 0) {
    return new Uint8Array(0);
  }
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前浏览器不支持解压 Deflate 压缩格式的文件');
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);

  // Preferred deadlock-free path: stream Blob through DecompressionStream into Response
  if (
    typeof Blob !== 'undefined' &&
    typeof Response !== 'undefined' &&
    typeof Blob.prototype.stream === 'function'
  ) {
    const stream = new Blob([copy])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  // Fallback: concurrently write and read so readable backpressure can never deadlock writer
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();

  const writeTask = (async () => {
    await writer.write(copy);
    await writer.close();
  })();

  const readTask = (async () => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  })();

  const [, out] = await Promise.all([writeTask, readTask]);
  return out;
}

export interface ParseZipOptions {
  maxEntries?: number;
  contextLabel?: string;
  signal?: AbortSignal;
  onProgress?: (current: number, total: number) => void;
}

/**
 * Pure zero-dependency PKZIP reader supporting STORE (0) and DEFLATE (8) entries,
 * with strict bounds validation and CRC32 integrity verification.
 */
export async function parseZipBytes(
  bytes: Uint8Array,
  options?: ParseZipOptions
): Promise<Map<string, Uint8Array>> {
  const maxEntries = options?.maxEntries ?? 500;
  const label = options?.contextLabel ?? '.micr 项目文件';

  if (bytes.byteLength < 22) {
    throw new Error(`文件损坏或不是有效的 ZIP / ${label}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory record (0x06054b50) from the end
  const minEocdOffset = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minEocdOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error(`无法识别的压缩结构，文件不是有效的 ${label}`);
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  if (
    totalEntries > maxEntries ||
    centralDirOffset + centralDirSize > eocdOffset
  ) {
    throw new Error(`${label}目录结构异常或文件数量超出安全限制`);
  }

  const decoder = new TextDecoder('utf-8');
  const entries = new Map<string, Uint8Array>();

  let ptr = centralDirOffset;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (options?.signal?.aborted) {
      throw new Error('ABORTED');
    }
    if (ptr + 46 > bytes.byteLength || view.getUint32(ptr, true) !== 0x02014b50) {
      throw new Error(`${label}中央目录损坏`);
    }
    const generalPurposeFlag = view.getUint16(ptr + 8, true);
    if ((generalPurposeFlag & 0x0001) !== 0) {
      throw new Error(`${label}已加密，请先取消密码保护后再导入`);
    }
    const compressionMethod = view.getUint16(ptr + 10, true);
    const expectedCrc = view.getUint32(ptr + 16, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const uncompressedSize = view.getUint32(ptr + 24, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);

    if (ptr + 46 + nameLen > bytes.byteLength) {
      throw new Error('项目文件条目名称越界');
    }
    const rawName = decoder.decode(
      bytes.subarray(ptr + 46, ptr + 46 + nameLen)
    );
    ptr += 46 + nameLen + extraLen + commentLen;

    if (
      rawName.includes('..') ||
      rawName.startsWith('/') ||
      rawName.startsWith('\\')
    ) {
      throw new Error(`检测到不安全的项目文件路径：「${rawName}」`);
    }
    const name = rawName.replace(/\\/g, '/');

    if (
      localHeaderOffset + 30 > bytes.byteLength ||
      view.getUint32(localHeaderOffset, true) !== 0x04034b50
    ) {
      throw new Error(`项目文件内部条目「${name}」头信息损坏`);
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > bytes.byteLength) {
      throw new Error(`项目文件内部条目「${name}」数据不完整`);
    }

    const rawSlice = bytes.subarray(dataStart, dataEnd);
    let data: Uint8Array;
    if (uncompressedSize === 0 && compressedSize === 0) {
      data = new Uint8Array(0);
    } else if (compressionMethod === 0) {
      data = rawSlice.slice();
    } else if (compressionMethod === 8) {
      data = await inflateRawBytes(rawSlice);
    } else {
      throw new Error(`不支持的压缩方式 (${compressionMethod})，无法读取「${name}」`);
    }

    if (data.byteLength !== uncompressedSize) {
      throw new Error(`项目文件条目「${name}」长度校验失败`);
    }
    if (computeCrc32(data) !== expectedCrc) {
      throw new Error(`项目文件条目「${name}」完整性校验失败（文件可能已损坏）`);
    }

    entries.set(name, data);
    if (options?.onProgress && (idx % 6 === 0 || idx === totalEntries - 1)) {
      options.onProgress(idx + 1, totalEntries);
    }
  }

  return entries;
}
