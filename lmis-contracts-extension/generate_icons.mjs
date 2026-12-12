import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import zlib from "zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const iconsDir = path.join(__dirname, "icons");
if (!fs.existsSync(iconsDir)) {
  fs.mkdirSync(iconsDir, { recursive: true });
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let j = 0; j < 8; j++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcData = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcData), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

/**
 * Renders a crisp, clean ledger-table geometric icon (no decorative/AI motifs):
 * Deep slate-navy rounded background, warm amber header stripe, and structured table cells.
 */
function createContractsTablePng(size) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(size, 0);
  ihdrData.writeUInt32BE(size, 4);
  ihdrData.writeUInt8(8, 8);
  ihdrData.writeUInt8(6, 9);
  const ihdrChunk = createChunk("IHDR", ihdrData);

  const scanlineLength = size * 4 + 1;
  const rawData = Buffer.alloc(size * scanlineLength);

  const pad = Math.max(2, Math.round(size * 0.16));
  const cornerRadius = Math.max(2, Math.round(size * 0.18));
  const stroke = Math.max(1, Math.round(size * 0.065));

  const left = pad;
  const right = size - pad - 1;
  const top = pad;
  const bottom = size - pad - 1;
  const innerW = right - left;
  const innerH = bottom - top;
  const headerBottom = top + Math.max(3, Math.round(innerH * 0.3));
  const row2Y = top + Math.round(innerH * 0.64);
  const colSplitX = left + Math.round(innerW * 0.42);

  for (let y = 0; y < size; y++) {
    const rowOffset = y * scanlineLength;
    rawData[rowOffset] = 0;

    for (let x = 0; x < size; x++) {
      const px = rowOffset + 1 + x * 4;

      // Rounded-square alpha mask
      const cx = Math.min(Math.max(x, cornerRadius), size - 1 - cornerRadius);
      const cy = Math.min(Math.max(y, cornerRadius), size - 1 - cornerRadius);
      const outOfRoundedRect =
        (x < cornerRadius || x > size - 1 - cornerRadius) &&
        (y < cornerRadius || y > size - 1 - cornerRadius) &&
        Math.hypot(x - cx, y - cy) > cornerRadius;

      if (outOfRoundedRect) {
        rawData[px] = 0;
        rawData[px + 1] = 0;
        rawData[px + 2] = 0;
        rawData[px + 3] = 0;
        continue;
      }

      // Default background: deep slate-navy rgb(24, 52, 92)
      let r = 24;
      let g = 52;
      let b = 92;
      const a = 255;

      const inBox = x >= left && x <= right && y >= top && y <= bottom;
      if (inBox) {
        const isBorder =
          x < left + stroke ||
          x > right - stroke ||
          y < top + stroke ||
          y > bottom - stroke;
        const isHeaderFill =
          !isBorder && y >= top + stroke && y < headerBottom;
        const isGridLine =
          !isBorder &&
          (Math.abs(y - headerBottom) < Math.max(1, Math.floor(stroke * 0.85)) ||
            Math.abs(y - row2Y) < Math.max(1, Math.floor(stroke * 0.75)) ||
            (y >= headerBottom && Math.abs(x - colSplitX) < Math.max(1, Math.floor(stroke * 0.75))));

        if (isBorder || isGridLine) {
          // Crisp off-white table lines
          r = 248;
          g = 250;
          b = 252;
        } else if (isHeaderFill) {
          // Warm amber table header rgb(217, 119, 6)
          r = 217;
          g = 119;
          b = 6;
        } else {
          // Subtle lighter slate interior rgb(38, 72, 122)
          r = 38;
          g = 72;
          b = 122;
        }
      }

      rawData[px] = r;
      rawData[px + 1] = g;
      rawData[px + 2] = b;
      rawData[px + 3] = a;
    }
  }

  const idatChunk = createChunk("IDAT", zlib.deflateSync(rawData));
  const iendChunk = createChunk("IEND", Buffer.alloc(0));
  return Buffer.concat([signature, ihdrChunk, idatChunk, iendChunk]);
}

for (const size of [16, 48, 128]) {
  fs.writeFileSync(path.join(iconsDir, `icon-${size}.png`), createContractsTablePng(size));
}
console.log("Generated Ethio-LMIS Contracts Collector icons (16, 48, 128).");
