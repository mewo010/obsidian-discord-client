// Generates the PNG / ICO / ICNS icon set for src-tauri/icons.
// Uses only Node built-ins (zlib), so it needs no extra packages.
// The images use a palette so the files stay small.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

const OUT = "src-tauri/icons";
mkdirSync(OUT, { recursive: true });

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

const SHADES = 24;
const TRANSPARENT = 0;
const WHITE = SHADES + 1;

const palette = [Buffer.from([0, 0, 0])];
for (let i = 0; i < SHADES; i++) {
  const t = i / (SHADES - 1);
  palette.push(
    Buffer.from([
      Math.round(139 + (59 - 139) * t),
      Math.round(92 + (20 - 92) * t),
      Math.round(246 + (110 - 246) * t),
    ]),
  );
}
palette.push(Buffer.from([245, 243, 255]));

const trns = Buffer.alloc(palette.length);
trns[TRANSPARENT] = 0;
for (let i = 1; i < palette.length; i++) trns[i] = 255;

function roundedRectInside(x, y, size, pad, radius) {
  const lo = pad;
  const hi = size - pad;
  if (x < lo || y < lo || x >= hi || y >= hi) return false;
  const cx = Math.min(Math.max(x, lo + radius), hi - radius);
  const cy = Math.min(Math.max(y, lo + radius), hi - radius);
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius * radius;
}

function render(size) {
  const pad = Math.max(1, Math.round(size * 0.06));
  const radius = Math.max(2, size * 0.24);
  const cx = size / 2;
  const cy = size / 2;
  const ringOuter = size * 0.3;
  const ringInner = size * 0.215;
  const rows = Buffer.alloc(size * (size + 1));

  for (let y = 0; y < size; y++) {
    const row = y * (size + 1);
    rows[row] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      let index = TRANSPARENT;
      if (roundedRectInside(x, y, size, pad, radius)) {
        const r = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (r <= ringOuter && r >= ringInner) {
          index = WHITE;
        } else {
          const t = (y - pad) / Math.max(1, size - pad * 2);
          const shade = Math.round(Math.min(1, Math.max(0, t)) * (SHADES - 1));
          index = 1 + shade;
        }
      }
      rows[row + 1 + x] = index;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 3; // palette
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("PLTE", Buffer.concat(palette)),
    chunk("tRNS", trns),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + images.length * 16;
  for (const { size, data } of images) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

function icns(images) {
  const entries = images.map(({ type, data }) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, "ascii");
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const body = Buffer.concat(entries);
  const head = Buffer.alloc(8);
  head.write("icns", 0, "ascii");
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

const png = new Map();
for (const size of [16, 30, 32, 44, 48, 50, 64, 71, 89, 107, 128, 142, 150, 256, 284, 310, 512]) {
  png.set(size, render(size));
}

writeFileSync(`${OUT}/32x32.png`, png.get(32));
writeFileSync(`${OUT}/128x128.png`, png.get(128));
writeFileSync(`${OUT}/128x128@2x.png`, png.get(256));
writeFileSync(`${OUT}/icon.png`, png.get(512));
writeFileSync(
  `${OUT}/icon.ico`,
  ico([16, 32, 48, 64, 128, 256].map((size) => ({ size, data: png.get(size) }))),
);
writeFileSync(
  `${OUT}/icon.icns`,
  icns([
    { type: "ic07", data: png.get(128) },
    { type: "ic08", data: png.get(256) },
  ]),
);

for (const [size, name] of [
  [30, "Square30x30Logo.png"],
  [44, "Square44x44Logo.png"],
  [71, "Square71x71Logo.png"],
  [89, "Square89x89Logo.png"],
  [107, "Square107x107Logo.png"],
  [142, "Square142x142Logo.png"],
  [150, "Square150x150Logo.png"],
  [284, "Square284x284Logo.png"],
  [310, "Square310x310Logo.png"],
  [50, "StoreLogo.png"],
]) {
  writeFileSync(`${OUT}/${name}`, png.get(size));
}

console.log("icons written to", OUT);
