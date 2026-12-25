// Draws the PNG app icons (same picture as icon.svg). Run: node tools/make-icons.js
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const BACK = [29, 20, 40], GOLD = [255, 178, 36], PINK = [228, 80, 122];
const colour = (x, y) => {
  const d = Math.hypot(x - 0.5, y - 0.5);
  if (d > 0.344 || d < 0.086) return BACK;
  return x < 0.5 ? GOLD : PINK;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
for (const size of [180, 192, 512]) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const S = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      for (let i = 0; i < S * S; i++) colour((x + ((i % S) + 0.5) / S) / size, (y + (Math.floor(i / S) + 0.5) / S) / size).forEach((v, c) => { sum[c] += v; });
      sum.forEach((v, c) => { raw[y * (size * 3 + 1) + 1 + x * 3 + c] = Math.round(v / (S * S)); });
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 2;
  writeFileSync(new URL(`../public/icons/icon-${size}.png`, import.meta.url),
    Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
