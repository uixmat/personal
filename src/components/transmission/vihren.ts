import type { Field } from "./engine";
import { emptyTargets, type Targets } from "./sample";

interface Meta {
  hmax: number;
  hmin: number;
  ne: [number, number];
  nw: [number, number];
  se: [number, number];
  size: number;
  sw: [number, number];
}

interface Geo {
  borders: Float32Array;
  bulgaria: Float32Array;
  coast: Float32Array;
  heights: Uint16Array;
  meta: Meta;
}

let cache: Promise<Geo> | null = null;

function load() {
  const bin = (path: string) => fetch(path).then((r) => r.arrayBuffer());
  cache ??= Promise.all([
    bin("/geo/europe-coast.f32"),
    bin("/geo/europe-borders.f32"),
    bin("/geo/bulgaria.f32"),
    bin("/geo/pirin.u16"),
    fetch("/geo/pirin.json").then((r) => r.json() as Promise<Meta>),
  ]).then(([coast, borders, bulgaria, heights, meta]) => ({
    coast: new Float32Array(coast),
    borders: new Float32Array(borders),
    bulgaria: new Float32Array(bulgaria),
    heights: new Uint16Array(heights),
    meta,
  }));
  return cache;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Europe's rough centre in km from Vihren (the map data is centred on the summit). */
const EUROPE = { x: -500, y: 1150, width: 5200 };
const PIRIN_WIDTH = 52;
const TILT = (64 * Math.PI) / 180;
const RELIEF = 2.4;
/** Past 1 the descent is over: further scroll belongs to the snow chart. */
export const MAX_PROGRESS = 1.45;

export interface DescentFrame {
  /** Roughly how high a camera would be to frame this view, in km. */
  altitude: number;
  /** Summit position in centred screen px (y up), after perspective. */
  peak: { x: number; y: number };
}

/**
 * Pirin, approached from orbit. Every particle has a place on the ground in
 * km around Vihren: Europe's coasts and borders as dotted lines, Bulgaria's
 * outline, and the Pirin heightmap. Scrolling zooms ~100× from the continent
 * to the range, then tilts the camera toward the horizon and lifts the relief
 * into real 3D.
 */
export class Descent {
  private readonly count: number;
  private readonly gx: Float32Array;
  private readonly gy: Float32Array;
  private readonly gh: Float32Array;
  private readonly ga: Float32Array;
  /** Where each particle sits on the continental map before the zoom. */
  private readonly mx: Float32Array;
  private readonly my: Float32Array;
  private readonly ma: Float32Array;
  private readonly field: Field;
  private readonly summitH: number;
  progress = 0;
  target = 0;
  /** Push the whole scene back (negative z) or down, for compositions. */
  zOffset = 0;
  yOffset = 0;
  /** Particles before this index draw only map lines (off-screen at the ridge). */
  readonly lines: number;

  private constructor(field: Field, geo: Geo) {
    this.field = field;
    const small = field.w < 768;
    const xs: number[] = [];
    const ys: number[] = [];
    const hs: number[] = [];
    const as: number[] = [];
    const dot = (x: number, y: number, h: number, a: number) => {
      xs.push(x);
      ys.push(y);
      hs.push(h);
      as.push(a);
    };
    const line = (segs: Float32Array, spacing: number, alpha: number) => {
      for (let k = 0; k < segs.length; k += 4) {
        const x1 = segs[k];
        const y1 = segs[k + 1];
        const x2 = segs[k + 2];
        const y2 = segs[k + 3];
        const steps = Math.max(
          1,
          Math.round(Math.hypot(x2 - x1, y2 - y1) / spacing)
        );
        for (let s = 0; s < steps; s += 1) {
          const t = (s + Math.random()) / steps;
          dot(
            x1 + (x2 - x1) * t,
            y1 + (y2 - y1) * t,
            0,
            alpha * (0.6 + Math.random() * 0.4)
          );
        }
      }
    };
    line(geo.coast, small ? 15 : 10, 0.6);
    line(geo.borders, small ? 22 : 15, 0.38);
    line(geo.bulgaria, small ? 1.6 : 1, 0.6);

    // The range: random heightmap samples, bilinear in height and position,
    // so no lattice shows when the camera is low.
    const { size, hmin, hmax, nw, ne, sw, se } = geo.meta;
    const H = geo.heights;
    const at = (i: number, j: number) => H[j * size + i] / 65_535;
    const height = (u: number, v: number) => {
      const x = u * (size - 1);
      const y = v * (size - 1);
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const x1 = Math.min(size - 1, x0 + 1);
      const y1 = Math.min(size - 1, y0 + 1);
      const fx = x - x0;
      const fy = y - y0;
      return (
        (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) +
        (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy
      );
    };
    const corner = (u: number, v: number, c: 0 | 1) =>
      (nw[c] * (1 - u) + ne[c] * u) * (1 - v) +
      (sw[c] * (1 - u) + se[c] * u) * v;
    const ground = Math.min(
      field.n - xs.length - 2000,
      small ? 11_000 : 27_000
    );
    const e = 1 / size;
    for (let i = 0; i < ground; i += 1) {
      const u = Math.random();
      const v = Math.random();
      const hv = height(u, v);
      const slope =
        (height(Math.min(1, u + e), v) - height(Math.max(0, u - e), v)) * 70;
      const km = (hmin + hv * (hmax - hmin)) / 1000;
      const shade = Math.min(1, Math.max(0.18, 0.5 + slope + hv * 0.45));
      dot(corner(u, v, 0), corner(u, v, 1), km, shade * 0.7);
    }
    this.summitH = hmax / 1000;

    this.count = xs.length;
    this.gx = Float32Array.from(xs);
    this.gy = Float32Array.from(ys);
    this.gh = Float32Array.from(hs);
    this.ga = Float32Array.from(as);
    this.mx = Float32Array.from(xs);
    this.my = Float32Array.from(ys);
    this.ma = Float32Array.from(as);

    // From orbit the range is a single point, so its particles start out
    // drawing Europe instead: spread along every coast and border by length,
    // then streaming into Pirin as the camera falls.
    const sets = [
      { segs: geo.coast, alpha: 0.6 },
      { segs: geo.borders, alpha: 0.38 },
    ];
    const lengths: number[] = [];
    const refs: [Float32Array, number, number][] = [];
    let total = 0;
    for (const { segs, alpha } of sets) {
      for (let k = 0; k < segs.length; k += 4) {
        total += Math.hypot(segs[k + 2] - segs[k], segs[k + 3] - segs[k + 1]);
        lengths.push(total);
        refs.push([segs, k, alpha]);
      }
    }
    const groundStart = this.count - ground;
    this.lines = groundStart;
    for (let i = groundStart; i < this.count; i += 1) {
      const r = Math.random() * total;
      let lo = 0;
      let hi = lengths.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (lengths[mid] < r) {
          lo = mid + 1;
        } else {
          hi = mid;
        }
      }
      const [segs, k, alpha] = refs[lo];
      const t = Math.random();
      this.mx[i] = segs[k] + (segs[k + 2] - segs[k]) * t;
      this.my[i] = segs[k + 1] + (segs[k + 3] - segs[k + 1]) * t;
      this.ma[i] = alpha * (0.6 + Math.random() * 0.4);
    }
  }

  static async create(field: Field) {
    return new Descent(field, await load());
  }

  /** px per km at progress p: exponential, so the zoom speed feels constant. */
  private scale(p: number) {
    const { w, h } = this.field;
    const s0 = (w * 0.95) / EUROPE.width;
    const s1 = (Math.max(w, h * 1.2) * 1.25) / PIRIN_WIDTH;
    return s0 * (s1 / s0) ** smooth(0, 0.82, p);
  }

  /** Ground point (km, height in km) → particle space at progress p. */
  private place(
    x: number,
    y: number,
    h: number,
    p: number
  ): [number, number, number] {
    const s = this.scale(p);
    const s0 = this.scale(0);
    // Europe starts centred; Vihren slides to the middle as we fall.
    const slide = 1 - smooth(0, 0.45, p);
    const X = x * s - EUROPE.x * s0 * slide;
    const Y = y * s - EUROPE.y * s0 * slide;
    const tilt = TILT * smooth(0.55, 1, p);
    const lift = RELIEF * smooth(0.6, 1, p);
    const Hh = h * s * lift;
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    const drop = this.field.h * 0.12 * smooth(0.55, 1, p);
    const focus = this.summitH * s * lift * 0.5;
    return [
      X,
      Y * cos + Hh * sin - drop + this.yOffset,
      -Y * sin + Hh * cos - focus + this.zOffset,
    ];
  }

  /** Particle i at progress p: on the map from orbit, on the ground below. */
  private at(i: number, p: number): [number, number, number, number] {
    const ground = this.place(this.gx[i], this.gy[i], this.gh[i], p);
    const b = smooth(0.1, 0.5, p);
    if (b >= 1 || (this.mx[i] === this.gx[i] && this.my[i] === this.gy[i])) {
      return [...ground, this.ga[i]];
    }
    const map = this.place(this.mx[i], this.my[i], 0, p);
    // Each particle leaves its coastline at its own moment.
    const e = smooth(0, 1, b * 1.6 - ((i % 97) / 97) * 0.6);
    return [
      map[0] + (ground[0] - map[0]) * e,
      map[1] + (ground[1] - map[1]) * e,
      map[2] + (ground[2] - map[2]) * e,
      this.ma[i] + (this.ga[i] - this.ma[i]) * e,
    ];
  }

  /** The map at the current progress, with spare particles as snow. */
  targets(): Targets {
    const { n, w, h } = this.field;
    const t = emptyTargets(n);
    for (let i = 0; i < n; i += 1) {
      if (i < this.count) {
        const [x, y, z, a] = this.at(i, Math.min(1, this.progress));
        t.xy[i * 2] = x;
        t.xy[i * 2 + 1] = y;
        t.z[i] = z;
        t.alpha[i] = a;
      } else {
        t.z[i] = 300 - Math.random() * 1500;
        const spread = 1.1 + Math.max(0, -t.z[i]) / 1000;
        t.xy[i * 2] = (Math.random() - 0.5) * w * spread;
        t.xy[i * 2 + 1] = (Math.random() - 0.5) * h * spread;
        t.alpha[i] = 0.2 + Math.random() * 0.4;
        t.drift[i] = 1;
      }
    }
    return t;
  }

  /** Push the descent; 1 is the whole fall from orbit to the ridge. */
  travel(delta: number) {
    this.target = Math.min(MAX_PROGRESS, Math.max(0, this.target + delta));
  }

  /** Ease toward the scroll target and write every ground particle. */
  step(dt: number, write = true, from = 0): DescentFrame {
    this.progress += (this.target - this.progress) * (1 - Math.exp(-dt * 3));
    const p = Math.min(1, this.progress);
    if (write) {
      for (let i = from; i < this.count; i += 1) {
        const [x, y, z, a] = this.at(i, p);
        this.field.write(i, x, y, z, a);
      }
      this.field.flag(this.count, false, from);
    }

    const [px, py, pz] = this.place(0, 0, this.summitH, p);
    const D = this.field.depth;
    const k = D / Math.max(D - pz, 40);
    return {
      peak: { x: px * k, y: py * k },
      altitude: Math.max(3, (this.field.w / this.scale(p)) * 0.9),
    };
  }
}
