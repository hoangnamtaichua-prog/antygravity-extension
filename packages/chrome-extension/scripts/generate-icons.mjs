import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SIZES = [16, 24, 32, 48, 128];
const OUT_DIR = path.resolve(import.meta.dirname, '..', 'public', 'icons');

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function roundedRectCoverage(px, py, size, radius) {
  const half = size / 2;
  const dx = Math.abs(px - half) - (half - radius);
  const dy = Math.abs(py - half) - (half - radius);
  const dist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius;
  return Math.max(0, Math.min(1, 0.5 - dist));
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const wx = px - x1;
  const wy = py - y1;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq));
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const pad = size * 0.06;
  const radius = size * 0.24;
  const stroke = Math.max(1.2, size * 0.11);

  // Stylized "A" / delta mark coordinates normalized to icon size
  const topX = size * 0.5;
  const topY = size * 0.25;
  const leftX = size * 0.28;
  const leftY = size * 0.74;
  const rightX = size * 0.72;
  const rightY = size * 0.74;
  const barY = size * 0.58;
  const barL = size * 0.37;
  const barR = size * 0.63;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const bgAlpha = roundedRectCoverage(px - pad, py - pad, size - pad * 2, radius);
      if (bgAlpha <= 0) continue;

      const t = (x + y) / (2 * size);
      const rBg = Math.round(37 + (6 - 37) * t);
      const gBg = Math.round(99 + (182 - 99) * t);
      const bBg = Math.round(235 + (212 - 235) * t);

      const d1 = distToSegment(px, py, topX, topY, leftX, leftY);
      const d2 = distToSegment(px, py, topX, topY, rightX, rightY);
      const d3 = distToSegment(px, py, barL, barY, barR, barY);
      const minD = Math.min(d1, d2, d3);
      const glyphCov = Math.max(0, Math.min(1, (stroke * 0.55 - minD) + 0.5));

      const r = Math.round(rBg * (1 - glyphCov) + 255 * glyphCov);
      const g = Math.round(gBg * (1 - glyphCov) + 255 * glyphCov);
      const b = Math.round(bBg * (1 - glyphCov) + 255 * glyphCov);
      const a = Math.round(bgAlpha * 255);

      const idx = (y * size + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = a;
    }
  }
  return encodePng(size, size, rgba);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const size of SIZES) {
  const outPath = path.join(OUT_DIR, `icon-${size}.png`);
  fs.writeFileSync(outPath, renderIcon(size));
}
console.log(`Generated ${SIZES.length} PNG icons in ${OUT_DIR}`);
