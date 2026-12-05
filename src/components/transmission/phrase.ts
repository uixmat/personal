import type { Field } from "./engine";
import {
  geistFamily,
  placeDust,
  sampleIcon,
  sampleText,
  type Targets,
  toTargets,
} from "./sample";

let measure: CanvasRenderingContext2D | null = null;

export function widthAt(text: string, size: number, weight: number) {
  measure ??= document.createElement("canvas").getContext("2d");
  if (!measure) {
    return text.length * size * 0.5;
  }
  measure.font = `${weight} ${size}px ${geistFamily()}`;
  measure.letterSpacing = `${-0.035 * size}px`;
  return measure.measureText(text).width;
}

export interface PhraseOptions {
  centerY?: number;
  dust?: number;
  /** Largest type size as a share of viewport height. */
  maxSize?: number;
  weight?: number;
}

/**
 * Size type to the viewport: one line per block on wide screens; on phones,
 * wrap at a readable size instead of shrinking to nothing.
 */
export function phrase(
  field: Field,
  blocks: string[],
  options: PhraseOptions = {}
): Targets {
  const { w, h } = field;
  const weight = options.weight ?? 560;
  const longest = Math.max(...blocks.map((b) => widthAt(b, 100, weight)));
  const cap = Math.min(h * (options.maxSize ?? 0.2), 230);
  let size = Math.min(cap, (100 * w * 0.82) / longest);
  let maxWidth = w * 0.9;
  const floor = Math.min(w * 0.115, 64);
  if (size < floor) {
    size = floor;
    maxWidth = w * 0.86;
  }
  const sample = sampleText({
    blocks,
    w,
    h,
    size,
    weight,
    maxWidth,
    step: size > 90 ? 2 : 1,
    centerY: options.centerY,
  });
  return toTargets(sample, field.n, w, h, options.dust ?? 0.1);
}

export function dust(field: Field, brightness = 1): Targets {
  const t = toTargets(null, field.n, field.w, field.h);
  if (brightness !== 1) {
    for (let i = 0; i < t.alpha.length; i += 1) {
      t.alpha[i] *= brightness;
    }
  }
  return t;
}

export interface Beat {
  caption: string;
  /** Depth in px at rest; scrolling brings it to the focal plane. */
  depth: number;
  icon?: string;
  /** Colour point cloud from portrait.ts; drawn instead of the title. */
  portrait?: Float32Array;
  title: string;
  /** Horizontal offset as a share of viewport width. */
  x: number;
}

export const BEAT_SPACING = 1150;

/** Where the portrait's particles live in a journey, for the turning hook. */
export interface PortraitSlot {
  /** Per particle: local x, y, z (px, before turning). */
  base: Float32Array;
  count: number;
  depth: number;
  offsetX: number;
  offsetY: number;
  start: number;
}

/**
 * Home at rest: dust in depth plus each beat (type, a mark, or the portrait)
 * placed further and further into the dark, waiting for the camera.
 */
export function journey(
  field: Field,
  beats: Beat[]
): { portrait: PortraitSlot | null; targets: Targets } {
  const { n, w, h } = field;
  const t = toTargets(null, n, w, h);
  t.color = new Float32Array(n * 4);
  const hasPortrait = beats.some((b) => b.portrait);
  const portraitShare = hasPortrait ? Math.floor(n * 0.36) : 0;
  const share = Math.floor(
    (n * (hasPortrait ? 0.3 : 0.55)) / beats.filter((b) => !b.portrait).length
  );
  let cursor = 0;
  let portrait: PortraitSlot | null = null;
  const D = field.depth;
  for (const beat of beats) {
    if (beat.portrait) {
      const cloud = beat.portrait;
      const points = cloud.length / 6;
      const S = Math.min(h * 0.62, w * 0.8);
      const count = portraitShare;
      const base = new Float32Array(count * 3);
      const offsetX = beat.x * w;
      const offsetY = h * 0.03;
      // Every point once (shuffled) before any repeats, so the face keeps
      // all its detail instead of a random two-thirds of it.
      const order = Uint32Array.from({ length: points }, (_, k) => k);
      for (let k = points - 1; k > 0; k -= 1) {
        const r = Math.floor(Math.random() * (k + 1));
        [order[k], order[r]] = [order[r], order[k]];
      }
      for (let k = 0; k < count; k += 1) {
        const i = cursor + k;
        const p = order[k % points] * 6;
        const jx = (Math.random() - 0.5) / 180;
        const jy = (Math.random() - 0.5) / 180;
        base[k * 3] = (cloud[p] + jx) * S;
        base[k * 3 + 1] = (cloud[p + 1] + jy) * S;
        base[k * 3 + 2] = cloud[p + 2] * S * 0.55;
        t.xy[i * 2] = base[k * 3] + offsetX;
        t.xy[i * 2 + 1] = base[k * 3 + 1] + offsetY;
        t.z[i] = base[k * 3 + 2] - beat.depth;
        // Colour is hue × brightness; brightness drives alpha so the dark
        // features (eyes, brows, beard) read as gaps in the light.
        const peak = Math.max(cloud[p + 3], cloud[p + 4], cloud[p + 5], 1e-4);
        t.alpha[i] = 0.1 + peak * 1.15;
        t.drift[i] = 0;
        t.color[i * 4] = Math.min(1, (cloud[p + 3] / peak) * 0.95);
        t.color[i * 4 + 1] = Math.min(1, (cloud[p + 4] / peak) * 0.95);
        t.color[i * 4 + 2] = Math.min(1, (cloud[p + 5] / peak) * 0.95);
        t.color[i * 4 + 3] = 1;
      }
      portrait = {
        base,
        count,
        depth: beat.depth,
        offsetX,
        offsetY,
        start: cursor,
      };
      cursor += count;
      continue;
    }
    const sample = beat.icon
      ? sampleIcon(beat.icon, w, h, Math.min(w * 0.5, h * 0.42), 2, h * 0.05)
      : sampleText({
          blocks: [beat.title],
          w,
          h,
          size: Math.min(w * (w < 768 ? 0.16 : 0.1), 150),
          step: 2,
          maxWidth: w * 0.9,
          weight: 560,
          centerY: h * 0.04,
        });
    const offset = beat.x * w;
    // Icons are anamorphic: scattered through a deep volume, each particle
    // sized so that only from the end of the journey do they line up.
    const spread = beat.icon ? D * 0.3 : 6;
    for (let k = 0; k < share && sample.count > 0; k += 1) {
      const i = cursor + k;
      const pick = Math.floor(Math.random() * sample.count);
      const dz = (Math.random() * 2 - 1) * spread;
      const f = beat.icon ? (D - dz) / D : 1;
      t.xy[i * 2] = (sample.xy[pick * 2] + offset) * f;
      t.xy[i * 2 + 1] = sample.xy[pick * 2 + 1] * f;
      t.z[i] = -beat.depth + dz;
      t.alpha[i] = sample.weight[pick] * 0.9;
      t.drift[i] = 0;
    }
    cursor += share;
  }
  for (let i = cursor; i < n; i += 1) {
    placeDust(t, i, w, h);
  }
  return { targets: t, portrait };
}

export const wait = (seconds: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const id = setTimeout(resolve, seconds * 1000);
    signal?.addEventListener("abort", () => {
      clearTimeout(id);
      reject(signal.reason);
    });
  });

/**
 * Hand everything to the wind: a gust, then a long decelerating drift while
 * the focus pulls toward the lens so the departing ash softens into bokeh.
 */
export function dissolve(field: Field, seconds = 1.6) {
  field.tween("focus", 240, seconds * 1.2, "out");
  return field.tween("scatter", 1, seconds, "linear");
}

/** Fly airborne particles to new targets, landing softly as focus racks in. */
export async function condense(
  field: Field,
  targets: Targets,
  seconds = 2.4,
  rest = 0
) {
  field.setTargets(targets);
  field.tween("morph", 1, seconds, "linear");
  field.uniforms.uFocus.value = Math.max(field.uniforms.uFocus.value, 160);
  field.tween("focus", 0, seconds * 1.05, "out");
  await field.tween("scatter", rest, seconds, "out");
}
