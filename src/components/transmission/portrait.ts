/**
 * Matt's portrait as a colour point cloud, built offline from a photo by
 * scripts/build-portrait.mjs: [x, y, z, r, g, b] per point, x/y in −0.5…0.5
 * (y up) and z a sculpted depth.
 */
let cache: Promise<Float32Array> | null = null;

export function loadPortrait() {
  cache ??= fetch("/portrait.f32")
    .then((r) => r.arrayBuffer())
    .then((b) => new Float32Array(b));
  return cache;
}

export const PORTRAIT_STRIDE = 6;

/** Rotate a point (yaw about y, then pitch about x). */
export function turn(
  x: number,
  y: number,
  z: number,
  yaw: number,
  pitch: number
): [number, number, number] {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const x1 = x * cy + z * sy;
  const z1 = -x * sy + z * cy;
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  return [x1, y * cp - z1 * sp, y * sp + z1 * cp];
}
