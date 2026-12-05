// Turns a square portrait (raw rgb24, N×N) into a particle point cloud:
// Float32 [x, y, z, r, g, b] per point, x/y in −0.5…0.5 (y up), z a sculpted
// depth (head as an ellipsoid, nose forward, shoulders as a cylinder).
// Usage: node scripts/build-portrait.mjs in.rgb 220 public/portrait.f32
import { readFileSync, writeFileSync } from "node:fs";

const [input, sizeArg, output] = process.argv.slice(2);
const N = Number(sizeArg);
const px = readFileSync(input);
const out = [];
// Luminance of each kept point, stretched afterwards so the features (eyes,
// brows, beard) read as darker against the skin.
const lums = [];
const kinds = [];
const head = { x: 0.5, y: 0.385, rx: 0.235, ry: 0.345 };
const face = { x: 0.5, y: 0.4, rx: 0.17, ry: 0.27 };
const nose = { x: 0.5, y: 0.45 };

for (let j = 0; j < N; j += 1) {
  for (let i = 0; i < N; i += 1) {
    const k = (j * N + i) * 3;
    const r = px[k] / 255;
    const g = px[k + 1] / 255;
    const b = px[k + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const sat = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
    const u = (i + 0.5) / N;
    const v = (j + 0.5) / N;
    const hx = (u - head.x) / head.rx;
    const hy = (v - head.y) / head.ry;
    const inHead = hx * hx + hy * hy <= 1;
    const fx = (u - face.x) / face.rx;
    const fy = (v - face.y) / face.ry;
    const inFace = fx * fx + fy * fy <= 1;
    const background = l > 0.38 && sat < 0.14;
    const shirt = v > 0.66 && l < 0.2;

    let z = 0;
    let rgb = [r, g, b];
    if (inFace || (inHead && !background)) {
      z = Math.sqrt(Math.max(0, 1 - hx * hx - hy * hy)) * 0.3;
      const nd = ((u - nose.x) / 0.05) ** 2 + ((v - nose.y) / 0.07) ** 2;
      z += Math.exp(-nd) * 0.06;
    } else if (shirt) {
      const sx = (u - 0.5) / 0.6;
      z = Math.sqrt(Math.max(0, 1 - sx * sx)) * 0.16 - 0.08;
      // Half density, and a faint cool rim so the black tee reads on black
      // without outshining the face.
      if ((i + j) % 2 === 1) {
        continue;
      }
      rgb = [0.1 + r, 0.11 + g, 0.16 + b];
    } else if (
      v > 0.55 &&
      Math.abs(u - 0.5) < 0.15 &&
      !background &&
      sat > 0.18
    ) {
      z = 0.12; // neck
    } else {
      continue;
    }
    out.push(u - 0.5, 0.5 - v, z, ...rgb);
    lums.push(0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]);
    kinds.push(shirt ? 1 : 0);
  }
}

// Levels: stretch the face's 4th–97th percentile to the full range, then
// store colour as hue × stretched brightness (the renderer reads the max
// channel as brightness).
const faceLums = lums.filter((_, i) => kinds[i] === 0).sort((a, b) => a - b);
const lo = faceLums[Math.floor(faceLums.length * 0.04)];
const hi = faceLums[Math.floor(faceLums.length * 0.97)];
for (let i = 0; i < lums.length; i += 1) {
  const o = i * 6;
  const peak = Math.max(out[o + 3], out[o + 4], out[o + 5], 1e-4);
  // A floor keeps the darkest parts (beard, mouth) as dim texture, not holes.
  let level =
    0.2 + 0.8 * Math.min(1, Math.max(0, (lums[i] - lo) / (hi - lo))) ** 0.9;
  if (kinds[i] === 1) {
    level = 0.22 + level * 0.25;
  }
  for (let c = 3; c < 6; c += 1) {
    out[o + c] = (out[o + c] / peak) * level;
  }
}
writeFileSync(output, Buffer.from(new Float32Array(out).buffer));
console.log(`${out.length / 6} points → ${output}`);
