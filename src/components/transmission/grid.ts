import type { Receiver } from "./audio";
import { QUOTES } from "./content";
import type { Field } from "./engine";
import { emptyTargets, placeDust, sampleText, type Targets } from "./sample";

const FREE = 0;
const SEEKING = 1;
const LOCKED = 2;
const CELL = 70;
const CALM_SPEED = 2400;
const BREAK_SPEED = 4200;
const COMPLETE_AT = 0.22;
const GHOST_ALPHA = 0.5;

/**
 * Müller-Brockmann, played. Loose particles drift on a current. A slow
 * cursor calms them and they lock onto a dot-matrix lattice of the quote; a
 * hasty one knocks them loose again.
 */
export class GridGame {
  readonly count: number;
  private readonly nodes: Float32Array;
  /** A denser sample of the same quote, drawn as the always-legible ghost. */
  private readonly ghost: Float32Array;
  private readonly owner: Int32Array;
  private readonly cells = new Map<number, number[]>();
  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly pz: Float32Array;
  private readonly rest: Float32Array;
  private readonly state: Uint8Array;
  private readonly claim: Int32Array;
  private readonly radius: number;
  private locked = 0;
  private time = 0;
  private lastLock = 0;
  private finishing = false;
  private done = false;
  private glow = 0;
  private readonly prevMouse = { x: 99_999, y: 99_999 };
  private readonly field: Field;
  private readonly receiver: Receiver;
  private readonly onProgress: (p: number) => void;
  private readonly onComplete: () => void;

  constructor(
    field: Field,
    receiver: Receiver,
    onProgress: (p: number) => void,
    onComplete: () => void
  ) {
    this.field = field;
    this.receiver = receiver;
    this.onProgress = onProgress;
    this.onComplete = onComplete;
    const { w, h } = field;
    const small = w < 768;
    const size = small ? w * 0.1 : Math.min(Math.max(w * 0.056, 44), 86);
    const spacing = small ? 4 : 5;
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
        leading: 1.28,
        jitter,
        centerY: h * 0.03,
      });
    const lattice = quote(spacing, false);
    this.nodes = lattice.xy;
    this.owner = new Int32Array(lattice.count).fill(-1);
    for (let k = 0; k < lattice.count; k += 1) {
      const key = this.cellKey(this.nodes[k * 2], this.nodes[k * 2 + 1]);
      const list = this.cells.get(key);
      if (list) {
        list.push(k);
      } else {
        this.cells.set(key, [k]);
      }
    }
    this.count = Math.min(field.n, Math.ceil(lattice.count * 1.3));
    // The ghost fills the glyphs solidly so the quote reads before it's played.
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
    this.radius = small ? 160 : 250;
    for (let i = 0; i < this.count; i += 1) {
      this.px[i] = (Math.random() - 0.5) * w;
      this.py[i] = (Math.random() - 0.5) * h;
      // Loose particles float off the focal plane, soft; they sharpen as they lock.
      this.rest[i] =
        (Math.random() < 0.5 ? -1 : 1) * (70 + Math.random() * 220);
      this.pz[i] = this.rest[i];
    }
  }

  get total() {
    return this.owner.length;
  }

  /**
   * Starting positions for the hand-off. Spare particles trace the quote as a
   * faint, out-of-focus ghost so you can see what you're bringing into focus.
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

  private cellKey(x: number, y: number) {
    return Math.floor(x / CELL) * 73_856_093 + Math.floor(y / CELL);
  }

  private nearestFreeNode(x: number, y: number, reach: number) {
    let best = -1;
    let bestD = reach * reach;
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
      for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
        const list = this.cells.get(gx * 73_856_093 + gy);
        if (!list) {
          continue;
        }
        for (const k of list) {
          if (this.owner[k] !== -1) {
            continue;
          }
          const dx = this.nodes[k * 2] - x;
          const dy = this.nodes[k * 2 + 1] - y;
          const d = dx * dx + dy * dy;
          if (d < bestD) {
            bestD = d;
            best = k;
          }
        }
      }
    }
    return best;
  }

  private release(i: number) {
    const k = this.claim[i];
    if (k >= 0) {
      if (this.state[i] === LOCKED) {
        this.locked -= 1;
      }
      this.owner[k] = -1;
    }
    this.claim[i] = -1;
    this.state[i] = FREE;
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

  /** Claim every remaining node with the nearest loose particles. */
  private finish() {
    this.finishing = true;
    this.receiver.play("transmit");
    let cursor = 0;
    for (let k = 0; k < this.owner.length; k += 1) {
      if (this.owner[k] !== -1) {
        continue;
      }
      while (cursor < this.count && this.state[cursor] !== FREE) {
        cursor += 1;
      }
      if (cursor >= this.count) {
        break;
      }
      this.owner[k] = cursor;
      this.claim[cursor] = k;
      this.state[cursor] = SEEKING;
    }
  }

  private readonly step = (dt: number) => {
    const { w, h } = this.field;
    this.time += dt;
    const t = this.time;
    const mouse = this.field.pointerPosition;
    const mvx = (mouse.x - this.prevMouse.x) / Math.max(dt, 0.001);
    const mvy = (mouse.y - this.prevMouse.y) / Math.max(dt, 0.001);
    const speed = Math.min(5000, Math.hypot(mvx, mvy));
    this.prevMouse.x = mouse.x;
    this.prevMouse.y = mouse.y;
    const r = this.radius;
    const calm = speed < CALM_SPEED;
    const damp = Math.exp(-dt * 7);

    for (let i = 0; i < this.count; i += 1) {
      let x = this.px[i];
      let y = this.py[i];
      const dx = x - mouse.x;
      const dy = y - mouse.y;
      const d = Math.hypot(dx, dy);
      const s = this.state[i];

      if (s === LOCKED) {
        if (!this.finishing && speed > BREAK_SPEED && d < r * 0.55) {
          this.release(i);
          this.vx[i] = mvx * 0.25 + (Math.random() - 0.5) * 200;
          this.vy[i] = mvy * 0.25 + (Math.random() - 0.5) * 200;
        } else {
          this.field.write(i, x, y, 0, 1);
          continue;
        }
      }

      if (this.state[i] === SEEKING) {
        const k = this.claim[i];
        const tx = this.nodes[k * 2];
        const ty = this.nodes[k * 2 + 1];
        const pull = this.finishing ? 5 : 9;
        this.vx[i] = (tx - x) * pull;
        this.vy[i] = (ty - y) * pull;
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
        // The current: slow, curling, never still.
        const a =
          Math.sin(x * 0.0035 + t * 0.25) * 1.7 +
          Math.cos(y * 0.0042 - t * 0.18) * 1.7 +
          (i % 7) * 0.12;
        const flow = 34 + (i % 5) * 7;
        this.vx[i] += (Math.cos(a) * flow - this.vx[i]) * dt * 0.9;
        this.vy[i] += (Math.sin(a) * flow - this.vy[i]) * dt * 0.9;
        if (d < r) {
          const f = 1 - d / r;
          if (calm) {
            this.vx[i] *= damp;
            this.vy[i] *= damp;
            if (!this.finishing && f > 0.05) {
              const k = this.nearestFreeNode(x, y, 50 + f * 70);
              if (k >= 0) {
                this.owner[k] = i;
                this.claim[i] = k;
                this.state[i] = SEEKING;
              }
            }
          } else {
            this.vx[i] += (mvx * 0.6 + (dx / (d + 1)) * 600) * f * dt * 3;
            this.vy[i] += (mvy * 0.6 + (dy / (d + 1)) * 600) * f * dt * 3;
          }
        }
      }

      x += this.vx[i] * dt;
      y += this.vy[i] * dt;
      if (this.state[i] === FREE) {
        if (x > w / 2) {
          x -= w;
        }
        if (x < -w / 2) {
          x += w;
        }
        if (y > h / 2) {
          y -= h;
        }
        if (y < -h / 2) {
          y += h;
        }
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

    // The quote also assembles itself, slowly, so it always reads in the end;
    // a still hand just makes it happen much faster.
    if (!this.finishing) {
      for (let tries = 0; tries < 6; tries += 1) {
        const i = Math.floor(Math.random() * this.count);
        if (this.state[i] !== FREE) {
          continue;
        }
        const k = this.nearestFreeNode(this.px[i], this.py[i], 70);
        if (k >= 0) {
          this.owner[k] = i;
          this.claim[i] = k;
          this.state[i] = SEEKING;
        }
      }
    }

    const progress = this.locked / this.owner.length;
    this.onProgress(progress);
    if (!this.finishing && progress >= COMPLETE_AT) {
      this.finish();
    }
    if (this.finishing && !this.done && this.locked >= this.owner.length) {
      this.done = true;
      this.onComplete();
    }
    // Once registered, the ghost underneath brightens so the quote reads solid.
    if (this.done && this.glow < 1) {
      this.glow = Math.min(1, this.glow + dt / 1.2);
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
  };
}
