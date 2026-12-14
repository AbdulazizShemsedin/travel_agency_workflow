/**
 * The backend's Te'shir `.xls` (Excel 97-2003, BIFF8) has two faults in its workbook header that
 * make Excel report a damaged file and drop all the text:
 *   1. it opens an interface block (INTERFACEHDR) and never closes it, and
 *   2. it has no workbook window (WINDOW1) record.
 * This removes the first and adds the second. Cells, styles and column widths are not touched.
 *
 * Returns null when the file has neither fault or is not the simple shape handled here, so the
 * original is downloaded unchanged. A corrected backend export is therefore left alone.
 */

const BOF = 0x0809;
const EOF = 0x000a;
const BOUNDSHEET = 0x0085;
const CODEPAGE = 0x0042;
const WINDOW1 = 0x003d;
const INTERFACEHDR = 0x00e1;
const INTERFACEEND = 0x00e2;
/** Row indexes holding file offsets; files that have them are left alone. */
const OFFSET_INDEXES = [0x020b, 0x00d7];

const SECTOR = 512;
const MINI_CUTOFF = 4096;
const END_OF_CHAIN = 0xfffffffe;
const FREE = 0xffffffff;
const FAT_SECTOR = 0xfffffffd;

interface BiffRecord {
  id: number;
  offset: number;
  body: Uint8Array;
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The `Workbook` stream, when it is the only stream in the file and stored in normal sectors. */
function readWorkbookStream(file: Uint8Array): Uint8Array | null {
  const data = view(file);
  if (file.length < SECTOR || data.getUint32(0, true) !== 0xe011cfd0 || data.getUint16(30, true) !== 9) return null;

  const sector = (index: number) => file.subarray(SECTOR * (index + 1), SECTOR * (index + 2));
  const fatCount = data.getUint32(44, true);
  if (fatCount > 109) return null;
  const fat: number[] = [];
  for (let i = 0; i < fatCount; i++) {
    const table = view(sector(data.getUint32(76 + i * 4, true)));
    for (let j = 0; j < SECTOR / 4; j++) fat.push(table.getUint32(j * 4, true));
  }
  const readChain = (start: number) => {
    const parts: Uint8Array[] = [];
    for (let at = start; at < 0xfffffffa && parts.length <= fat.length; at = fat[at]) parts.push(sector(at));
    return concat(parts);
  };

  const directory = readChain(data.getUint32(48, true));
  const streams: { name: string; start: number; size: number }[] = [];
  for (let at = 0; at + 128 <= directory.length; at += 128) {
    const entry = view(directory.subarray(at, at + 128));
    if (entry.getUint8(66) !== 2) continue;
    const name = new TextDecoder("utf-16le").decode(
      directory.subarray(at, at + Math.max(0, entry.getUint16(64, true) - 2))
    );
    streams.push({ name, start: entry.getUint32(116, true), size: entry.getUint32(120, true) });
  }
  if (streams.length !== 1 || streams[0].name !== "Workbook" || streams[0].size < MINI_CUTOFF) return null;
  return readChain(streams[0].start).subarray(0, streams[0].size);
}

/** Wraps a workbook stream in a new compound file. */
function writeCompoundFile(workbook: Uint8Array): Uint8Array | null {
  const stream = new Uint8Array(Math.max(workbook.length, MINI_CUTOFF));
  stream.set(workbook);
  const streamSectors = Math.ceil(stream.length / SECTOR);
  let fatCount = 1;
  while (fatCount * (SECTOR / 4) < fatCount + 1 + streamSectors) fatCount++;
  if (fatCount > 109) return null;

  const directorySector = fatCount;
  const firstStreamSector = fatCount + 1;
  const file = new Uint8Array(SECTOR * (1 + fatCount + 1 + streamSectors));
  const data = view(file);
  const u32 = (at: number, value: number) => data.setUint32(at, value, true);
  const u16 = (at: number, value: number) => data.setUint16(at, value, true);

  file.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  u16(24, 0x3e);
  u16(26, 3);
  u16(28, 0xfffe);
  u16(30, 9);
  u16(32, 6);
  u32(44, fatCount);
  u32(48, directorySector);
  u32(56, MINI_CUTOFF);
  u32(60, END_OF_CHAIN);
  u32(68, END_OF_CHAIN);
  for (let i = 0; i < 109; i++) u32(76 + i * 4, i < fatCount ? i : FREE);

  for (let i = 0; i < fatCount * (SECTOR / 4); i++) {
    let next = FREE;
    if (i < fatCount) next = FAT_SECTOR;
    else if (i === directorySector) next = END_OF_CHAIN;
    else if (i < firstStreamSector + streamSectors) next = i === firstStreamSector + streamSectors - 1 ? END_OF_CHAIN : i + 1;
    u32(SECTOR + i * 4, next);
  }

  const directory = SECTOR * (1 + directorySector);
  const entry = (index: number, name: string, type: number, child: number, start: number, size: number) => {
    const at = directory + index * 128;
    for (let i = 0; i < name.length; i++) u16(at + i * 2, name.charCodeAt(i));
    u16(at + 64, name ? (name.length + 1) * 2 : 0);
    file[at + 66] = type;
    file[at + 67] = type ? 1 : 0;
    u32(at + 68, FREE);
    u32(at + 72, FREE);
    u32(at + 76, child);
    u32(at + 116, start);
    u32(at + 120, size);
  };
  entry(0, "Root Entry", 5, 1, END_OF_CHAIN, 0);
  entry(1, "Workbook", 2, FREE, firstStreamSector, stream.length);
  entry(2, "", 0, FREE, 0, 0);
  entry(3, "", 0, FREE, 0, 0);

  file.set(stream, SECTOR * (1 + firstStreamSector));
  return file;
}

function record(id: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + body.length);
  view(out).setUint16(0, id, true);
  view(out).setUint16(2, body.length, true);
  out.set(body, 4);
  return out;
}

/** A window at the top left, sized normally, showing the first sheet. */
function defaultWindow(): Uint8Array {
  const body = new Uint8Array(18);
  [0, 0, 0x4000, 0x2000, 0x0038, 0, 0, 1, 600].forEach((value, i) => view(body).setUint16(i * 2, value, true));
  return record(WINDOW1, body);
}

function rewriteWorkbook(stream: Uint8Array): Uint8Array | null {
  const data = view(stream);
  const records: BiffRecord[] = [];
  for (let at = 0; at + 4 <= stream.length; ) {
    const id = data.getUint16(at, true);
    const length = data.getUint16(at + 2, true);
    if (id === 0 && length === 0) break;
    if (at + 4 + length > stream.length) return null;
    records.push({ id, offset: at, body: stream.subarray(at + 4, at + 4 + length) });
    at += 4 + length;
  }

  const first = records[0];
  if (!first || first.id !== BOF || view(first.body).getUint16(0, true) !== 0x0600) return null;
  if (records.some((r) => OFFSET_INDEXES.includes(r.id))) return null;

  const globalsEnd = records.findIndex((r) => r.id === EOF);
  const globals = records.slice(0, globalsEnd + 1);
  const unclosed = globals.some((r) => r.id === INTERFACEHDR) && !globals.some((r) => r.id === INTERFACEEND);
  const noWindow = !globals.some((r) => r.id === WINDOW1);
  if (globalsEnd < 0 || (!unclosed && !noWindow)) return null;

  const codepage = globals.find((r) => r.id === CODEPAGE);
  const firstSheetEntry = globals.find((r) => r.id === BOUNDSHEET);
  if (!firstSheetEntry) return null;

  const output: Uint8Array[] = [];
  const movedBofs = new Map<number, number>();
  const sheetPointers: Uint8Array[] = [];
  let at = 0;
  const push = (bytes: Uint8Array) => {
    output.push(bytes);
    at += bytes.length;
  };
  for (const item of records) {
    if (noWindow && !codepage && item === firstSheetEntry) push(defaultWindow());
    if (unclosed && item.id === INTERFACEHDR) continue;
    if (item.id === BOF) movedBofs.set(item.offset, at);
    const bytes = record(item.id, item.body);
    if (item.id === BOUNDSHEET) sheetPointers.push(bytes);
    push(bytes);
    if (noWindow && item === codepage) push(defaultWindow());
  }

  // Each sheet is listed by the file position of its start, which has moved.
  for (const pointer of sheetPointers) {
    const moved = movedBofs.get(view(pointer).getUint32(4, true));
    if (moved === undefined) return null;
    view(pointer).setUint32(4, moved, true);
  }
  return concat(output);
}

export function repairXlsHeader(file: Uint8Array): Uint8Array<ArrayBuffer> | null {
  try {
    const stream = readWorkbookStream(file);
    const rewritten = stream && rewriteWorkbook(stream);
    const result = rewritten ? writeCompoundFile(rewritten) : null;
    return result ? new Uint8Array(result) : null;
  } catch {
    return null;
  }
}
