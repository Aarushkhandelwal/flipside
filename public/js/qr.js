// Draws QR codes, so an invitation never has to be sent to another website to become a picture.
// Text as bytes, error correction level M, versions 1 to 15 (up to 412 characters).

// For each version: error correction bytes per block, then [blocks, data bytes per block] pairs.
const BLOCKS = [null,
  [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]],
  [26, [4, 43], [1, 44]], [30, [1, 50], [4, 51]], [22, [6, 36], [2, 37]], [22, [8, 37], [1, 38]], [24, [4, 40], [5, 41]], [24, [5, 41], [5, 42]]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70]];

// Arithmetic in the field the error correction uses
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = x << 1 ^ (x > 127 ? 0x11d : 0); }
const times = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function correction(data, count) {
  let rule = [1];
  for (let i = 0; i < count; i++) {
    const next = new Array(rule.length + 1).fill(0);
    rule.forEach((c, k) => { next[k] ^= c; next[k + 1] ^= times(c, EXP[i]); });
    rule = next;
  }
  const rest = [...data, ...new Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rest[i];
    if (f) rule.forEach((c, k) => { rest[i + k] ^= times(c, f); });
  }
  return rest.slice(data.length);
}

function codewords(bytes, version) {
  const [ecc, ...groups] = BLOCKS[version];
  const room = groups.reduce((n, [count, size]) => n + count * size, 0);
  const bits = [];
  const put = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push(value >> i & 1); };
  put(4, 4); // "bytes follow"
  put(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);
  const parts = [];
  let at = 0;
  for (const [count, size] of groups) for (let i = 0; i < count; i++) parts.push(data.slice(at, at += size));
  const checks = parts.map((p) => correction(p, ecc));
  const out = [];
  for (const list of [parts, checks]) for (let i = 0; i < Math.max(...list.map((p) => p.length)); i++) for (const p of list) if (i < p.length) out.push(p[i]);
  return out;
}

const MASKS = [(r, c) => (r + c) % 2, (r) => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2,
  (r, c) => (r * c) % 2 + (r * c) % 3, (r, c) => ((r * c) % 2 + (r * c) % 3) % 2, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2];

/** Remainder used to protect the format and version numbers. */
function protect(value, rule, length) {
  let rest = value << length;
  for (let i = 31 - Math.clz32(rest); rest && i >= length; i = 31 - Math.clz32(rest)) rest ^= rule << (i - length);
  return value << length | rest;
}

function draw(words, version, mask) {
  const size = version * 4 + 17;
  const grid = Array.from({ length: size }, () => new Array(size).fill(null)); // null: free for data
  const square = (row, col, reach, dark) => {
    for (let r = -reach; r <= reach; r++) for (let c = -reach; c <= reach; c++) if (grid[row + r]?.[col + c] !== undefined) grid[row + r][col + c] = dark(Math.max(Math.abs(r), Math.abs(c)));
  };
  for (const [r, c] of [[3, 3], [3, size - 4], [size - 4, 3]]) square(r, c, 4, (d) => d !== 2 && d !== 4);
  const spots = ALIGN[version];
  for (const r of spots) for (const c of spots) if (grid[r][c] === null) square(r, c, 2, (d) => d !== 1);
  for (let i = 8; i < size - 8; i++) { grid[6][i] = i % 2 === 0; grid[i][6] = i % 2 === 0; }

  const format = protect(mask, 0x537, 10) ^ 0x5412; // level M is written as 00
  const bit = (n, i) => Boolean(n >> i & 1);
  for (let i = 0; i < 15; i++) {
    grid[i < 6 ? i : i < 8 ? i + 1 : size - 15 + i][8] = bit(format, i);
    grid[8][i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i] = bit(format, i);
  }
  grid[size - 8][8] = true;
  if (version > 6) {
    const number = protect(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) grid[Math.floor(i / 3)][size - 11 + i % 3] = grid[size - 11 + i % 3][Math.floor(i / 3)] = bit(number, i);
  }

  let n = 0;
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let k = 0; k < size; k++) {
      const row = up ? size - 1 - k : k;
      for (const col of [right, right - 1]) {
        if (grid[row][col] !== null) continue;
        const dark = Boolean(words[n >> 3] >> (7 - n % 8) & 1);
        grid[row][col] = dark !== (MASKS[mask](row, col) === 0);
        n++;
      }
    }
  }
  return grid;
}

/** How hard a pattern is to scan: long runs, solid squares and look-alike corners all count against it. */
function trouble(grid) {
  const size = grid.length;
  let score = 0, dark = 0;
  for (const get of [(r, c) => grid[r][c], (r, c) => grid[c][r]]) {
    for (let r = 0; r < size; r++) {
      let run = 1, line = '';
      for (let c = 0; c < size; c++) {
        line += get(r, c) ? 1 : 0;
        if (c && get(r, c) === get(r, c - 1)) { run++; if (run === 5) score += 3; else if (run > 5) score++; } else run = 1;
      }
      score += 40 * (line.match(/(?=10111010000|00001011101)/g)?.length || 0);
    }
  }
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
    dark += grid[r][c];
    if (r && c && grid[r][c] === grid[r - 1][c] && grid[r][c] === grid[r][c - 1] && grid[r][c] === grid[r - 1][c - 1]) score += 3;
  }
  return score + 10 * Math.floor(Math.abs(dark / size / size - 0.5) * 20);
}

/** Rows of true (dark) and false squares. */
export function qrGrid(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const version = BLOCKS.findIndex((b, v) => b && bytes.length + (v < 10 ? 2 : 3) <= b.slice(1).reduce((n, [count, size]) => n + count * size, 0));
  if (version < 0) throw new Error('That is too long for a QR code.');
  const words = codewords(bytes, version);
  return MASKS.map((_, mask) => draw(words, version, mask)).map((grid) => [trouble(grid), grid]).sort((a, b) => a[0] - b[0])[0][1];
}

/** The same as an SVG path, with the white border scanners need. */
export function qrPath(text) {
  const grid = qrGrid(text);
  let d = '';
  grid.forEach((row, r) => row.forEach((dark, c) => { if (dark) d += `M${c + 4} ${r + 4}h1v1h-1z`; }));
  return { size: grid.length + 8, d };
}
