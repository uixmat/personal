/** Points sampled from rasterised type, in centred CSS-pixel space (y up). */
export interface Sample {
  count: number;
  /** Brightness 0–1 per point, read from the rasterised pixel. */
  weight: Float32Array;
  xy: Float32Array;
}

export function geistFamily() {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-geist-sans")
    .trim();
  return value || "system-ui, sans-serif";
}

function makeCanvas(w: number, h: number) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("2D canvas unavailable");
  }
  return ctx;
}

function readPoints(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  step: number,
  jitter: boolean
): Sample {
  const { data } = ctx.getImageData(0, 0, w, h);
  const xy: number[] = [];
  const weight: number[] = [];
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const v = data[(Math.round(y) * w + Math.round(x)) * 4] / 255;
      if (v < 0.25) {
        continue;
      }
      const jx = jitter ? (Math.random() - 0.5) * step : 0;
      const jy = jitter ? (Math.random() - 0.5) * step : 0;
      xy.push(x + jx - w / 2, h / 2 - (y + jy));
      weight.push(v);
    }
  }
  return {
    xy: new Float32Array(xy),
    weight: new Float32Array(weight),
    count: weight.length,
  };
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) {
    lines.push(line);
  }
  return lines;
}

export interface TextOptions {
  /** Paragraphs; each wraps independently. */
  blocks: string[];
  /** Vertical centre offset in px (positive = up). */
  centerY?: number;
  h: number;
  jitter?: boolean;
  leading?: number;
  maxWidth: number;
  size: number;
  step: number;
  /** Letter spacing in em. */
  tracking?: number;
  w: number;
  weight?: number;
}

/** Rasterise centred Geist type and sample it into points. */
export function sampleText(options: TextOptions): Sample {
  const {
    blocks,
    w,
    h,
    size,
    step,
    maxWidth,
    centerY = 0,
    weight = 560,
    leading = 1.08,
    jitter = true,
    tracking = -0.035,
  } = options;
  const ctx = makeCanvas(w, h);
  ctx.font = `${weight} ${size}px ${geistFamily()}`;
  ctx.letterSpacing = `${tracking * size}px`;
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lines = blocks.flatMap((block) => wrap(ctx, block, maxWidth));
  const lineHeight = size * leading;
  const top = h / 2 - centerY - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, i) => {
    ctx.fillText(line, w / 2, top + i * lineHeight);
  });
  return readPoints(ctx, w, h, step, jitter);
}

/**
 * Sample live DOM text exactly where it sits, word by word, in its own font
 * and colour — so particles can land on a paragraph before it appears.
 */
export function sampleElement(
  root: HTMLElement,
  w: number,
  h: number,
  step: number
): Sample {
  const ctx = makeCanvas(w, h);
  ctx.textBaseline = "middle";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent) {
      continue;
    }
    const style = getComputedStyle(parent);
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    ctx.letterSpacing =
      style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
    ctx.fillStyle = style.color;
    const text = node.textContent ?? "";
    const re = /\S+/gu;
    for (let match = re.exec(text); match; match = re.exec(text)) {
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const rect = range.getBoundingClientRect();
      ctx.fillText(match[0], rect.left, rect.top + rect.height / 2);
    }
  }
  return readPoints(ctx, w, h, step, true);
}

export interface Targets {
  alpha: Float32Array;
  /** Optional rgba per particle; a = how much it overrides the default tint. */
  color?: Float32Array;
  /** 1 = atmosphere: falls slowly like ash and lives in depth. */
  drift: Float32Array;
  xy: Float32Array;
  /** Depth in px; 0 is the focal plane, positive toward the viewer. */
  z: Float32Array;
}

export function emptyTargets(n: number): Targets {
  return {
    xy: new Float32Array(n * 2),
    z: new Float32Array(n),
    alpha: new Float32Array(n),
    drift: new Float32Array(n),
  };
}

/** One atmosphere mote: mostly deep behind the page, a few near the lens. */
export function placeDust(t: Targets, i: number, w: number, h: number) {
  const near = Math.random() < 0.12;
  t.z[i] = near ? 140 + Math.random() * 420 : -(Math.random() ** 0.7) * 1600;
  const spread = near ? 0.9 : 1.1 + (-t.z[i] / 1600) * 1.2;
  t.xy[i * 2] = (Math.random() - 0.5) * w * spread;
  t.xy[i * 2 + 1] = (Math.random() - 0.5) * h * spread;
  t.alpha[i] = Math.random() < 0.08 ? 0.6 : 0.06 + Math.random() * 0.2;
  t.drift[i] = 1;
}

/**
 * Spread `n` particles over a sample. A share become drifting dust in depth
 * so the field never goes fully dark.
 */
export function toTargets(
  sample: Sample | null,
  n: number,
  w: number,
  h: number,
  dust = 0.1,
  brightness = 1
): Targets {
  const t = emptyTargets(n);
  const textCount = sample?.count ? Math.floor(n * (1 - dust)) : 0;
  const density = sample?.count
    ? Math.min(1, (sample.count * 2.2) / textCount)
    : 1;
  for (let i = 0; i < n; i += 1) {
    if (sample && i < textCount) {
      const k = Math.floor(Math.random() * sample.count);
      t.xy[i * 2] = sample.xy[k * 2];
      t.xy[i * 2 + 1] = sample.xy[k * 2 + 1];
      t.z[i] = (Math.random() - 0.5) * 10;
      t.alpha[i] = sample.weight[k] * brightness * (0.45 + 0.55 * density);
    } else {
      placeDust(t, i, w, h);
    }
  }
  return t;
}

/** Rasterise a 24×24 SVG path (e.g. a brand mark) centred at `size` px. */
export function sampleIcon(
  path: string,
  w: number,
  h: number,
  size: number,
  step: number,
  centerY = 0
): Sample {
  const ctx = makeCanvas(w, h);
  ctx.translate(w / 2 - size / 2, h / 2 - centerY - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.fillStyle = "#fff";
  ctx.fill(new Path2D(path));
  return readPoints(ctx, w, h, step, true);
}
