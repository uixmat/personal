import type { Receiver } from "./audio";
import { QUOTES } from "./content";
import type { Field } from "./engine";
import { emptyTargets, placeDust, sampleText, type Targets } from "./sample";

const FREE = 0;
const SEEKING = 1;
const LOCKED = 2;
const GHOST_ALPHA = 0.5;
/** How quickly the registered amount chases the scroll. */
const FOLLOW = 5;

/**
 * Müller-Brockmann, scrolled into register. Loose particles drift on a
 * current; scrolling forward sets the quote in reading order, each particle
 * flying to its place on a dot-matrix lattice with a pentatonic note pitched
 * by where it lands. Scrolling back knocks them loose again, last set first.
 */
export class GridGame {
  readonly count: number;
  private readonly nodes: Float32Array;
  /** Lattice nodes in reading order: line by line, left to right. */
  private readonly order: Int32Array;
  /** A denser sample of the same quote, drawn as the always-legible ghost. */
  private readonly ghost: Float32Array;
  private readonly owner: Int32Array;
  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly pz: Float32Array;
  private readonly rest: Float32Array;
  private readonly state: Uint8Array;
  private readonly claim: Int32Array;
  /** Free particles, kept as a pool we can pop from and push back to. */
  private readonly free: Int32Array;
  private freeCount: number;
  /** Nodes handed out so far, in reading order. */
  private assigned = 0;
  private locked = 0;
  private time = 0;
  private lastLock = 0;
  private complete = false;
  private glow = 0;
  /** Where scrolling has asked the quote to be (0…1), and where it is. */
  private target = 0;
  private eased = 0;
  private readonly field: Field;
  private readonly receiver: Receiver;
  private readonly onProgress: (p: number) => void;
  private readonly onComplete: (complete: boolean) => void;

  constructor(
    field: Field,
    receiver: Receiver,
    onProgress: (p: number) => void,
    onComplete: (complete: boolean) => void
  ) {
    this.field = field;
    this.receiver = receiver;
    this.onProgress = onProgress;
    this.onComplete = onComplete;
    const { w, h } = field;
    const small = w < 768;
    const size = small ? w * 0.1 : Math.min(Math.max(w * 0.056, 44), 86);
    const spacing = small ? 4 : 5;
    const leading = 1.28;
    const quote = (step: number, jitter: boolean) =>
      sampleText({
        blocks: [QUOTES.grid.text],
        w,
        h,
        size,
        step,
        weight: 480,
        tracking: 0.01,
        maxWidth: small ? w * 0.88 : Math.min(w * 0.8, 1180),
        leading,
        jitter,
        centerY: h * 0.03,
      });
    const lattice = quote(spacing, false);
    this.nodes = lattice.xy;
    this.owner = new Int32Array(lattice.count).fill(-1);

    // Reading order: the line each node sits on (top first), then x, with a
    // little scatter so the edge of what's set reads like a typing cursor
    // rather than a hard wipe.
    let top = Number.NEGATIVE_INFINITY;
    for (let k = 0; k < lattice.count; k += 1) {
      top = Math.max(top, this.nodes[k * 2 + 1]);
    }
    const firstLine = top - size * 0.36;
    const lineHeight = size * leading;
    const keys = new Float64Array(lattice.count);
    for (let k = 0; k < lattice.count; k += 1) {
      const line = Math.max(
        0,
        Math.round((firstLine - this.nodes[k * 2 + 1]) / lineHeight)
      );
      keys[k] = line * 1e6 + this.nodes[k * 2] + Math.random() * size * 0.5;
    }
    this.order = Int32Array.from({ length: lattice.count }, (_, k) => k).sort(
      (a, b) => keys[a] - keys[b]
    );

    this.count = Math.min(field.n, Math.ceil(lattice.count * 1.3));
    // The ghost fills the glyphs solidly so the quote reads before it's set.
    const dense = quote(small ? 2 : 2.2, true);
    const room = Math.max(0, field.n - this.count - 1200);
    const keep = Math.min(room, dense.count);
    this.ghost = new Float32Array(keep * 2);
    for (let k = 0; k < keep; k += 1) {
      const pick =
        keep === dense.count ? k : Math.floor(Math.random() * dense.count);
      this.ghost[k * 2] = dense.xy[pick * 2];
      this.ghost[k * 2 + 1] = dense.xy[pick * 2 + 1];
    }

    this.px = new Float32Array(this.count);
    this.py = new Float32Array(this.count);
    this.vx = new Float32Array(this.count);
    this.vy = new Float32Array(this.count);
    this.pz = new Float32Array(this.count);
    this.rest = new Float32Array(this.count);
    this.state = new Uint8Array(this.count);
    this.claim = new Int32Array(this.count).fill(-1);
    this.free = Int32Array.from({ length: this.count }, (_, i) => i);
    this.freeCount = this.count;
    for (let i = 0; i < this.count; i += 1) {
      this.px[i] = (Math.random() - 0.5) * w;
      this.py[i] = (Math.random() - 0.5) * h;
      // Loose particles float off the focal plane, soft; they sharpen as they lock.
      this.rest[i] =
        (Math.random() < 0.5 ? -1 : 1) * (70 + Math.random() * 220);
      this.pz[i] = this.rest[i];
    }
  }

  /**
   * Starting positions for the hand-off. Spare particles trace the quote as a
   * faint ghost so you can see what you're bringing into register.
   */
  targets(): Targets {
    const { n, w, h } = this.field;
    const t = emptyTargets(n);
    const ghost = this.ghost.length / 2;
    for (let i = 0; i < n; i += 1) {
      if (i < this.count) {
        t.xy[i * 2] = this.px[i];
        t.xy[i * 2 + 1] = this.py[i];
        t.z[i] = this.pz[i];
        t.alpha[i] = 0.4;
      } else if (i < this.count + ghost) {
        const k = i - this.count;
        t.xy[i * 2] = this.ghost[k * 2];
        t.xy[i * 2 + 1] = this.ghost[k * 2 + 1];
        t.z[i] = 0;
        t.alpha[i] = GHOST_ALPHA;
      } else {
        placeDust(t, i, w, h);
        t.alpha[i] *= 0.5;
      }
    }
    return t;
  }

  start() {
    this.field.setFrameHook(this.step);
  }

  stop() {
    this.field.setFrameHook(null);
  }

  /** Scroll input: positive sets more of the quote, negative unsets it. */
  scroll(delta: number) {
    this.target = Math.min(1, Math.max(0, this.target + delta));
  }

  /** How far scrolling has asked for, 0…1. */
  get requested() {
    return this.target;
  }

  /** The free particle nearest to (x, y) among a random handful. */
  private takeFree(x: number, y: number) {
    if (this.freeCount === 0) {
      return -1;
    }
    let best = 0;
    let bestD = Number.POSITIVE_INFINITY;
    const tries = Math.min(this.freeCount, 24);
    for (let s = 0; s < tries; s += 1) {
      const slot = Math.floor(Math.random() * this.freeCount);
      const i = this.free[slot];
      const d = (this.px[i] - x) ** 2 + (this.py[i] - y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = slot;
      }
    }
    const i = this.free[best];
    this.freeCount -= 1;
    this.free[best] = this.free[this.freeCount];
    return i;
  }

  private setNode(k: number) {
    const i = this.takeFree(this.nodes[k * 2], this.nodes[k * 2 + 1]);
    if (i < 0) {
      return;
    }
    this.owner[k] = i;
    this.claim[i] = k;
    this.state[i] = SEEKING;
  }

  /** Knock a node's particle loose, flung off with a little glitchy kick. */
  private unsetNode(k: number) {
    const i = this.owner[k];
    this.owner[k] = -1;
    if (i < 0) {
      return;
    }
    if (this.state[i] === LOCKED) {
      this.locked -= 1;
    }
    this.state[i] = FREE;
    this.claim[i] = -1;
    this.vx[i] = (Math.random() - 0.5) * 420;
    this.vy[i] = (Math.random() - 0.2) * 300;
    this.free[this.freeCount] = i;
    this.freeCount += 1;
  }

  private lockSound(x: number) {
    const now = performance.now();
    if (now - this.lastLock < 45) {
      return;
    }
    this.lastLock = now;
    const u = x / this.field.w + 0.5;
    this.receiver.play("lock", { pitch: Math.floor(u * 11), pan: u * 2 - 1 });
  }

  /** Hand out (or take back) nodes in reading order as the scroll moves. */
  private follow(dt: number) {
    this.eased += (this.target - this.eased) * (1 - Math.exp(-dt * FOLLOW));
    if (Math.abs(this.target - this.eased) < 0.0005) {
      this.eased = this.target;
    }
    const want = Math.round(this.eased * this.owner.length);
    while (this.assigned < want) {
      this.setNode(this.order[this.assigned]);
      this.assigned += 1;
    }
    while (this.assigned > want) {
      this.assigned -= 1;
      this.unsetNode(this.order[this.assigned]);
    }
  }

  /** Registered, the ghost brightens so the quote reads solid; back, it dims. */
  private brighten(dt: number) {
    const goal = this.complete ? 1 : 0;
    if (this.glow === goal) {
      return;
    }
    const rate = dt / 1.2;
    this.glow =
      goal > this.glow
        ? Math.min(1, this.glow + rate)
        : Math.max(0, this.glow - rate * 2);
    const e = 1 - (1 - this.glow) ** 3;
    const a = GHOST_ALPHA + (0.95 - GHOST_ALPHA) * e;
    const ghost = this.ghost.length / 2;
    for (let k = 0; k < ghost; k += 1) {
      this.field.write(
        this.count + k,
        this.ghost[k * 2],
        this.ghost[k * 2 + 1],
        0,
        a
      );
    }
    this.field.flag(this.count + ghost, false, this.count);
  }

  private readonly step = (dt: number) => {
    const { w, h } = this.field;
    this.time += dt;
    const t = this.time;
    this.follow(dt);

    const mouse = this.field.pointerPosition;
    for (let i = 0; i < this.count; i += 1) {
      let x = this.px[i];
      let y = this.py[i];
      const s = this.state[i];

      if (s === LOCKED) {
        this.field.write(i, x, y, 0, 1);
        continue;
      }

      if (s === SEEKING) {
        const k = this.claim[i];
        const tx = this.nodes[k * 2];
        const ty = this.nodes[k * 2 + 1];
        this.vx[i] = (tx - x) * 9;
        this.vy[i] = (ty - y) * 9;
        if (Math.abs(tx - x) < 0.6 && Math.abs(ty - y) < 0.6) {
          this.px[i] = tx;
          this.py[i] = ty;
          this.state[i] = LOCKED;
          this.locked += 1;
          this.pz[i] = 0;
          this.lockSound(tx);
          this.field.write(i, tx, ty, 0, 1);
          continue;
        }
      } else {
        // The current: slow, curling, never still; the cursor parts it.
        const a =
          Math.sin(x * 0.0035 + t * 0.25) * 1.7 +
          Math.cos(y * 0.0042 - t * 0.18) * 1.7 +
          (i % 7) * 0.12;
        const flow = 34 + (i % 5) * 7;
        this.vx[i] += (Math.cos(a) * flow - this.vx[i]) * dt * 0.9;
        this.vy[i] += (Math.sin(a) * flow - this.vy[i]) * dt * 0.9;
        const dx = x - mouse.x;
        const dy = y - mouse.y;
        const d = Math.hypot(dx, dy);
        if (d < 140) {
          const f = (1 - d / 140) * 900 * dt;
          this.vx[i] += (dx / (d + 1)) * f;
          this.vy[i] += (dy / (d + 1)) * f;
        }
      }

      x += this.vx[i] * dt;
      y += this.vy[i] * dt;
      if (this.state[i] === FREE) {
        x = ((((x + w / 2) % w) + w) % w) - w / 2;
        y = ((((y + h / 2) % h) + h) % h) - h / 2;
      }
      this.px[i] = x;
      this.py[i] = y;
      const seeking = this.state[i] === SEEKING;
      const zTarget = seeking ? 0 : this.rest[i];
      this.pz[i] +=
        (zTarget - this.pz[i]) * (1 - Math.exp(-dt * (seeking ? 10 : 1.5)));
      this.field.write(i, x, y, this.pz[i], seeking ? 0.8 : 0.28);
    }
    this.field.flag(this.count);

    const total = this.owner.length;
    this.onProgress(this.locked / total);
    const complete = this.target >= 1 && this.locked >= total;
    if (complete !== this.complete) {
      this.complete = complete;
      if (complete) {
        this.receiver.play("transmit");
      }
      this.onComplete(complete);
    }
    this.brighten(dt);
  };
}
