import snow from "@/data/bansko-snow.json";
import type { Field } from "./engine";
import { emptyTargets, placeDust, type Targets } from "./sample";

/** Particles reserved for the crosshair line. */
export const crosshairCount = (n: number) => Math.floor(n * 0.016);

export const SNOW = {
  source: snow.source,
  recent: snow.seasons.recent,
  prior: snow.seasons.prior,
};

const DAYS = SNOW.recent.days.length - 1;

/** Chart frame in centred px (y up), shared by the particles and the DOM overlay. */
export interface SnowLayout {
  bottom: number;
  height: number;
  left: number;
  max: number;
  width: number;
}

export function snowLayout(field: Field): SnowLayout {
  const width = Math.min(field.w * 0.84, 1040);
  const height = Math.min(field.h * 0.4, 360);
  const peak = Math.max(
    SNOW.recent.days.at(-1)?.total ?? 0,
    SNOW.prior.days.at(-1)?.total ?? 0
  );
  return {
    left: -width / 2,
    bottom: -height / 2 - field.h * 0.03,
    width,
    height,
    max: Math.ceil(peak / 100) * 100,
  };
}

/** Cumulative cm at a fractional day, linearly interpolated. */
export function totalAt(days: { total: number }[], day: number) {
  const d = Math.min(DAYS, Math.max(0, day));
  const i = Math.floor(d);
  const a = days[i].total;
  const b = days[Math.min(DAYS, i + 1)].total;
  return a + (b - a) * (d - i);
}

export function dayFromX(layout: SnowLayout, x: number) {
  return Math.min(DAYS, Math.max(0, ((x - layout.left) / layout.width) * DAYS));
}

export function xOfDay(layout: SnowLayout, day: number) {
  return layout.left + (day / DAYS) * layout.width;
}

export function yOfTotal(layout: SnowLayout, total: number) {
  return layout.bottom + (total / layout.max) * layout.height;
}

/**
 * Last winter's snowfall at Bansko as particles: the season settles as a
 * drift under its curve (dense at the surface, thinning toward the ground),
 * the winter before is a dotted line, and the rest keeps falling.
 */
export function snowChart(field: Field): Targets {
  const { n, w, h } = field;
  const L = snowLayout(field);
  const t = emptyTargets(n);
  const line = Math.floor(n * 0.12);
  const area = Math.floor(n * 0.4);
  const prior = Math.floor(n * 0.07);
  const axis = Math.floor(n * 0.025);
  const grid = Math.floor(n * 0.025);
  let i = 0;
  // The first CROSSHAIR particles are reserved for the crosshair, which the
  // overlay writes directly each frame; they start hidden on the axis.
  for (; i < crosshairCount(n); i += 1) {
    t.xy[i * 2] = L.left;
    t.xy[i * 2 + 1] = L.bottom;
  }
  const put = (x: number, y: number, z: number, a: number) => {
    t.xy[i * 2] = x;
    t.xy[i * 2 + 1] = y;
    t.z[i] = z;
    t.alpha[i] = a;
    i += 1;
  };

  for (let k = 0; k < line; k += 1) {
    const day = Math.random() * DAYS;
    const y = yOfTotal(L, totalAt(SNOW.recent.days, day));
    put(
      xOfDay(L, day),
      y + (Math.random() - 0.5) * 2,
      (Math.random() - 0.5) * 6,
      0.95
    );
  }
  for (let k = 0; k < area; k += 1) {
    const day = Math.random() * DAYS;
    const top = yOfTotal(L, totalAt(SNOW.recent.days, day));
    const r = 1 - Math.random() ** 2.4;
    const y = L.bottom + (top - L.bottom) * r;
    put(xOfDay(L, day), y, (Math.random() - 0.5) * 50, 0.12 + 0.45 * r ** 3);
  }
  for (let k = 0; k < prior; ) {
    const day = Math.random() * DAYS;
    const x = xOfDay(L, day);
    if (Math.floor((x - L.left) / 5) % 2 === 0) {
      put(x, yOfTotal(L, totalAt(SNOW.prior.days, day)), 0, 0.5);
      k += 1;
    }
  }
  for (let k = 0; k < axis; k += 1) {
    put(L.left + Math.random() * L.width, L.bottom - 1, 0, 0.3);
  }
  for (let k = 0; k < grid; k += 1) {
    const level = (1 + Math.floor(Math.random() * 4)) / 4;
    const x = L.left + Math.random() * L.width;
    if (Math.floor(x / 3) % 3 === 0) {
      put(x, L.bottom + L.height * level, 0, 0.09);
    } else {
      k -= 1;
    }
  }
  for (; i < n; i += 1) {
    placeDust(t, i, w, h);
  }
  return t;
}
