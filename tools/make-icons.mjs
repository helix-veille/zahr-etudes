// Génère les icônes PNG du logo ZAHR (écran d'accueil du téléphone), sans dépendance.
// Usage : node tools/make-icons.mjs
import fs from "node:fs";
import zlib from "node:zlib";

const BG = [0x4e, 0x6b, 0x5b];
const FG = [0xf3, 0xf4, 0xef];
// Chaque pétale : pointe vers le centre + deux points d'attache d'un arc de rayon 29.
const PETALS = [
  [[128, 120], [103.72, 82.85], [152.28, 82.85]],
  [[136, 128], [173.15, 103.72], [173.15, 152.28]],
  [[128, 136], [152.28, 173.15], [103.72, 173.15]],
  [[120, 128], [82.85, 152.28], [82.85, 103.72]],
].map(([t, a, b]) => {
  const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const half = Math.hypot(a[0] - m[0], a[1] - m[1]);
  const d = Math.sqrt(29 * 29 - half * half);
  const len = Math.hypot(m[0] - t[0], m[1] - t[1]);
  const c = [m[0] + ((m[0] - t[0]) / len) * d, m[1] + ((m[1] - t[1]) / len) * d];
  return { t, a, b, c };
});
const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
function inTri(p, a, b, c) {
  const d1 = cross(a, b, p), d2 = cross(b, c, p), d3 = cross(c, a, p);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}
const inside = (x, y) =>
  PETALS.some(({ t, a, b, c }) => Math.hypot(x - c[0], y - c[1]) <= 29 || inTri([x, y], t, a, b));

// pad : marge autour du logo (0 = logo à la taille du favicon)
function render(size, pad = 0) {
  const SS = 4;
  const rows = [];
  const zoom = 1 - pad * 2;
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    for (let x = 0; x < size; x++) {
      let hit = 0;
      for (let j = 0; j < SS; j++)
        for (let i = 0; i < SS; i++) {
          const u = (((x + (i + 0.5) / SS) / size - 0.5) / zoom) * 256 + 128;
          const v = (((y + (j + 0.5) / SS) / size - 0.5) / zoom) * 256 + 128;
          if (inside(u, v)) hit++;
        }
      const k = hit / (SS * SS);
      for (let ch = 0; ch < 3; ch++) row[1 + x * 3 + ch] = Math.round(BG[ch] * (1 - k) + FG[ch] * k);
    }
    rows.push(row);
  }
  return png(size, Buffer.concat(rows));
}
function png(size, raw) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8 bits, RVB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const out = new URL("../public/", import.meta.url);
fs.writeFileSync(new URL("icon-192.png", out), render(192));
fs.writeFileSync(new URL("icon-512.png", out), render(512));
fs.writeFileSync(new URL("apple-touch-icon.png", out), render(180));
// Version avec plus de marge pour Android (icônes découpées en rond)
fs.writeFileSync(new URL("icon-maskable-512.png", out), render(512, 0.08));
console.log("icônes créées");
