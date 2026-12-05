import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OneFactor,
  OrthographicCamera,
  PlaneGeometry,
  Points,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { emptyTargets, placeDust, type Targets } from "./sample";
import {
  blurFragment,
  pointsFragment,
  pointsVertex,
  postFragment,
  postVertex,
} from "./shaders";

type Ease = "linear" | "in" | "out" | "inOut";
const EASES: Record<Ease, (t: number) => number> = {
  linear: (t) => t,
  in: (t) => t * t * t,
  out: (t) => 1 - (1 - t) ** 4,
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
};

type Channel =
  | "morph"
  | "scatter"
  | "light"
  | "repel"
  | "grain"
  | "scale"
  | "focus"
  | "aperture"
  | "haze"
  | "bloom"
  | "fall";

interface Tween {
  dur: number;
  ease: Ease;
  from: number;
  resolve: () => void;
  start: number;
  to: number;
}

/** Same per-particle morph curve as the vertex shader, for CPU hand-offs. */
function particleMorph(morph: number, seed: number) {
  const t = Math.min(1, Math.max(0, morph * 1.6 - seed * 0.6));
  return EASES.inOut(t);
}

export interface FieldOptions {
  /** Fixed render size in px (the OG lab renders 1200×630); defaults to the window. */
  height?: number;
  /** Called each frame for a 0–1 audio level that makes the dust breathe. */
  level?: () => number;
  pixelRatio?: number;
  /** Keep the last frame readable for PNG export / canvas recording. */
  preserveDrawingBuffer?: boolean;
  width?: number;
}

/**
 * One full-screen particle field seen through a lens. Every scene is a set of
 * targets for the same particles; nothing is created or destroyed, only
 * re-addressed.
 */
/** Pixel-density scales the adaptive renderer steps through. */
const QUALITY = [1, 0.85, 0.7];

export class Field {
  readonly n: number;
  w = 0;
  h = 0;
  /** Camera distance from the focal plane, in px. */
  depth = 1000;
  private readonly renderer: WebGLRenderer;
  private readonly camera = new OrthographicCamera();
  private readonly scene = new Scene();
  private readonly quad: Mesh;
  private readonly quadScene = new Scene();
  private readonly sceneTarget: WebGLRenderTarget;
  private readonly blurA: WebGLRenderTarget;
  private readonly blurB: WebGLRenderTarget;
  private readonly geometry = new BufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly blur: ShaderMaterial;
  private readonly post: ShaderMaterial;
  private readonly from: Float32Array;
  private readonly to: Float32Array;
  private readonly alpha: Float32Array;
  private readonly drift: Float32Array;
  private readonly colorFrom: Float32Array;
  private readonly colorTo: Float32Array;
  private readonly seed: Float32Array;
  private readonly tweens = new Map<Channel, Tween>();
  private readonly mouse = new Vector2(99_999, 99_999);
  private readonly mouseTarget = new Vector2(99_999, 99_999);
  private readonly tilt = new Vector2();
  private readonly level?: () => number;
  private fixed?: { h: number; ratio?: number; w: number };
  /** Freeze the clock (seconds) for reproducible stills; null runs live. */
  timeOverride: number | null = null;
  /** Hold the glitch at a level instead of letting it decay; null decays. */
  glitchHold: number | null = null;
  private glitchLevel = 0;
  private dirtyFrom = Number.POSITIVE_INFINITY;
  private dirtyTo = 0;
  private dirtyAll = false;
  private dollyTarget = 0;
  private dollyMax = 0;
  private raf = 0;
  private readonly startTime = performance.now();
  private lastDraw = 0;
  /** Index into QUALITY: pixel density scale, stepped down when slow. */
  private quality = 0;
  private slowFrames = 0;
  private onFrame: ((dt: number) => void) | null = null;
  private last = performance.now();

  constructor(canvas: HTMLCanvasElement, options: FieldOptions = {}) {
    this.level = options.level;
    if (options.width && options.height) {
      this.fixed = {
        w: options.width,
        h: options.height,
        ratio: options.pixelRatio,
      };
    }
    const small = (options.width ?? window.innerWidth) < 768;
    this.n = small ? 22_000 : 52_000;

    this.renderer = new WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
    });
    const rt = {
      type: HalfFloatType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
    };
    this.sceneTarget = new WebGLRenderTarget(1, 1, rt);
    this.blurA = new WebGLRenderTarget(1, 1, rt);
    this.blurB = new WebGLRenderTarget(1, 1, rt);

    const n = this.n;
    this.from = new Float32Array(n * 3);
    this.to = new Float32Array(n * 3);
    this.alpha = new Float32Array(n * 2);
    this.drift = new Float32Array(n * 2);
    this.colorFrom = new Float32Array(n * 4);
    this.colorTo = new Float32Array(n * 4);
    this.seed = new Float32Array(n * 4);
    for (let i = 0; i < n * 4; i += 1) {
      this.seed[i] = Math.random();
    }
    // Most particles fine, a few bright: a long tail reads as depth.
    for (let i = 0; i < n; i += 1) {
      this.seed[i * 4 + 2] = Math.random() ** 3;
    }

    this.geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array(n * 3), 3)
    );
    this.geometry.setAttribute("aFrom", new BufferAttribute(this.from, 3));
    this.geometry.setAttribute("aTo", new BufferAttribute(this.to, 3));
    this.geometry.setAttribute("aAlpha", new BufferAttribute(this.alpha, 2));
    this.geometry.setAttribute("aDrift", new BufferAttribute(this.drift, 2));
    this.geometry.setAttribute("aSeed", new BufferAttribute(this.seed, 4));
    this.geometry.setAttribute(
      "aColorFrom",
      new BufferAttribute(this.colorFrom, 4)
    );
    this.geometry.setAttribute(
      "aColorTo",
      new BufferAttribute(this.colorTo, 4)
    );

    this.material = new ShaderMaterial({
      vertexShader: pointsVertex,
      fragmentShader: pointsFragment,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      uniforms: {
        uTime: { value: 0 },
        uMorph: { value: 1 },
        uScatter: { value: 0.15 },
        uPixelRatio: { value: 1 },
        uPointScale: { value: 1 },
        uRepel: { value: 0.6 },
        uLight: { value: 0 },
        uLightRadius: { value: 220 },
        uAudio: { value: 0 },
        uFocus: { value: 0 },
        uAperture: { value: small ? 0.016 : 0.022 },
        uDepth: { value: 1000 },
        uFall: { value: 9 },
        uDolly: { value: 0 },
        uCam: { value: new Vector2() },
        uMouse: { value: this.mouse },
        uResolution: { value: new Vector2(1, 1) },
        uWind: { value: new Vector2(240, 10) },
      },
    });
    const points = new Points(this.geometry, this.material);
    points.frustumCulled = false;
    this.scene.add(points);

    this.blur = new ShaderMaterial({
      vertexShader: postVertex,
      fragmentShader: blurFragment,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uInput: { value: null },
        uStep: { value: new Vector2() },
        uThreshold: { value: 0 },
        uHazePass: { value: 0 },
        uTime: { value: 0 },
        uAspect: { value: 1 },
      },
    });
    this.post = new ShaderMaterial({
      vertexShader: postVertex,
      fragmentShader: postFragment,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uScene: { value: this.sceneTarget.texture },
        uBloom: { value: this.blurB.texture },
        uTime: { value: 0 },
        uGlitch: { value: 0 },
        uGrain: { value: 0.045 },
        uBloomStrength: { value: 0.8 },
        uHaze: { value: 0.6 },
        uAudio: { value: 0 },
        uResolution: { value: new Vector2(1, 1) },
      },
    });
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.post);
    this.quadScene.add(this.quad);

    this.resize();
    const start = emptyTargets(n);
    for (let i = 0; i < n; i += 1) {
      placeDust(start, i, this.w, this.h);
      start.alpha[i] *= 0.6;
    }
    this.setTargets(start, true);
    this.loop();
  }

  /** Fresh per-particle randomness (size, brightness, timing) from Math.random. */
  reseed() {
    for (let i = 0; i < this.n * 4; i += 1) {
      this.seed[i] = Math.random();
    }
    for (let i = 0; i < this.n; i += 1) {
      this.seed[i * 4 + 2] = Math.random() ** 3;
    }
    const attr = this.geometry.getAttribute("aSeed") as BufferAttribute;
    attr.needsUpdate = true;
  }

  get canvas() {
    return this.renderer.domElement;
  }

  get uniforms() {
    return this.material.uniforms;
  }

  /** Change a fixed-size field's dimensions (the lab renders several sizes). */
  setSize(w: number, h: number) {
    if (!this.fixed) {
      return;
    }
    this.fixed = { ...this.fixed, w, h };
    this.resize();
  }

  resize() {
    const w = this.fixed?.w ?? window.innerWidth;
    const h = this.fixed?.h ?? window.innerHeight;
    // Soft particles don't need retina density; the cap drops further if
    // the GPU can't hold the frame rate (see adapt()).
    const cap = (w < 768 ? 1.25 : 1.5) * QUALITY[this.quality];
    const dpr =
      this.fixed?.ratio ?? Math.max(1, Math.min(window.devicePixelRatio, cap));
    this.w = w;
    this.h = h;
    this.depth = Math.max(w, h) * 1.1;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, !this.fixed);
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    this.sceneTarget.setSize(pw, ph);
    const bw = Math.max(1, Math.round(pw / 4));
    const bh = Math.max(1, Math.round(ph / 4));
    this.blurA.setSize(bw, bh);
    this.blurB.setSize(bw, bh);
    Object.assign(this.camera, {
      left: -w / 2,
      right: w / 2,
      top: h / 2,
      bottom: -h / 2,
      near: -1,
      far: 1,
    });
    this.camera.updateProjectionMatrix();
    this.uniforms.uPixelRatio.value = dpr;
    this.uniforms.uDepth.value = this.depth;
    this.uniforms.uResolution.value.set(w, h);
    this.post.uniforms.uResolution.value.set(pw, ph);
  }

  /** Pointer in client px; pass null to send it away. */
  pointer(x: number | null, y = 0) {
    if (x === null) {
      this.mouseTarget.set(99_999, 99_999);
      return;
    }
    const nx = x - this.w / 2;
    const ny = this.h / 2 - y;
    if (this.mouse.x > 50_000) {
      this.mouse.set(nx, ny);
    }
    this.mouseTarget.set(nx, ny);
  }

  /** Device tilt, −1…1 per axis, steers the camera on phones. */
  setTilt(x: number, y: number) {
    this.tilt.set(x, y);
  }

  /** Allow scroll travel up to `max` px into depth (0 locks the camera). */
  setDollyRange(max: number) {
    this.dollyMax = max;
    this.dollyTarget = Math.min(this.dollyTarget, max);
  }

  /** Push the camera forward (positive) or back. */
  travel(delta: number) {
    this.dollyTarget = Math.min(
      this.dollyMax,
      Math.max(0, this.dollyTarget + delta)
    );
  }

  get dolly() {
    return this.uniforms.uDolly.value as number;
  }

  get pointerPosition() {
    return this.mouse;
  }

  /**
   * Re-address every particle. `from` becomes wherever each one is right now
   * (even mid-flight), so interrupting a transition never jumps.
   */
  setTargets(targets: Targets, instant = false) {
    const morph = this.uniforms.uMorph.value as number;
    for (let i = 0; i < this.n; i += 1) {
      const m = particleMorph(morph, this.seed[i * 4]);
      for (let c = 0; c < 3; c += 1) {
        const j = i * 3 + c;
        const now = this.from[j] + (this.to[j] - this.from[j]) * m;
        const next = c < 2 ? targets.xy[i * 2 + c] : targets.z[i];
        this.from[j] = instant ? next : now;
        this.to[j] = next;
      }
      const a =
        this.alpha[i * 2] + (this.alpha[i * 2 + 1] - this.alpha[i * 2]) * m;
      const d =
        this.drift[i * 2] + (this.drift[i * 2 + 1] - this.drift[i * 2]) * m;
      this.alpha[i * 2] = instant ? targets.alpha[i] : a;
      this.alpha[i * 2 + 1] = targets.alpha[i];
      this.drift[i * 2] = instant ? targets.drift[i] : d;
      this.drift[i * 2 + 1] = targets.drift[i];
      for (let c = 0; c < 4; c += 1) {
        const j = i * 4 + c;
        const now =
          this.colorFrom[j] + (this.colorTo[j] - this.colorFrom[j]) * m;
        // Untinted targets keep their rgb so the colour fades rather than shifts.
        const next = targets.color ? targets.color[j] : c < 3 ? now : 0;
        this.colorFrom[j] = instant ? next : now;
        this.colorTo[j] = next;
      }
    }
    this.uniforms.uMorph.value = instant ? 1 : 0;
    this.tweens.get("morph")?.resolve();
    this.tweens.delete("morph");
    this.flag(this.n, true);
  }

  /** Direct write for simulations: particle i sits exactly at (x, y, z). */
  write(i: number, x: number, y: number, z: number, a: number) {
    const j = i * 3;
    this.from[j] = x;
    this.from[j + 1] = y;
    this.from[j + 2] = z;
    this.to[j] = x;
    this.to[j + 1] = y;
    this.to[j + 2] = z;
    this.alpha[i * 2] = a;
    this.alpha[i * 2 + 1] = a;
    this.drift[i * 2] = 0;
    this.drift[i * 2 + 1] = 0;
  }

  /** Move particle i without touching its colour or brightness. */
  place(i: number, x: number, y: number, z: number) {
    const j = i * 3;
    this.from[j] = x;
    this.from[j + 1] = y;
    this.from[j + 2] = z;
    this.to[j] = x;
    this.to[j + 1] = y;
    this.to[j + 2] = z;
  }

  /** Fly the camera to an exact depth (clamped to the travel range). */
  travelTo(depth: number) {
    this.dollyTarget = Math.min(this.dollyMax, Math.max(0, depth));
  }

  /**
   * Mark particles [from, count) for upload after `write` calls. Ranges from
   * different callers in the same frame merge, so a per-frame writer (the
   * crosshair) never cancels a full re-address queued by `setTargets`.
   */
  flag(count: number, all = false, from = 0) {
    this.dirtyFrom = Math.min(this.dirtyFrom, from);
    this.dirtyTo = Math.max(this.dirtyTo, count);
    this.dirtyAll ||= all;
  }

  private upload() {
    if (this.dirtyTo <= this.dirtyFrom) {
      return;
    }
    const names = this.dirtyAll
      ? ([
          "aFrom",
          "aTo",
          "aAlpha",
          "aDrift",
          "aColorFrom",
          "aColorTo",
        ] as const)
      : (["aFrom", "aTo", "aAlpha"] as const);
    for (const name of names) {
      const attr = this.geometry.getAttribute(name) as BufferAttribute;
      attr.clearUpdateRanges();
      attr.addUpdateRange(
        this.dirtyFrom * attr.itemSize,
        (this.dirtyTo - this.dirtyFrom) * attr.itemSize
      );
      attr.needsUpdate = true;
    }
    this.dirtyFrom = Number.POSITIVE_INFINITY;
    this.dirtyTo = 0;
    this.dirtyAll = false;
  }

  tween(channel: Channel, to: number, seconds: number, ease: Ease = "inOut") {
    const uniform = this.channelUniform(channel);
    this.tweens.get(channel)?.resolve();
    this.tweens.delete(channel);
    return new Promise<void>((resolve) => {
      if (seconds <= 0) {
        uniform.value = to;
        resolve();
        return;
      }
      this.tweens.set(channel, {
        from: uniform.value,
        to,
        dur: seconds * 1000,
        start: performance.now(),
        ease,
        resolve,
      });
    });
  }

  /** Static burst: tearing and colour split that decays on its own. */
  glitch(amount = 1) {
    this.glitchLevel = Math.max(this.glitchLevel, amount);
  }

  /** Per-frame hook for scenes that simulate (Grid) or steer (Vihren). */
  setFrameHook(hook: ((dt: number) => void) | null) {
    this.onFrame = hook;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    for (const t of this.tweens.values()) {
      t.resolve();
    }
    this.geometry.dispose();
    this.material.dispose();
    this.blur.dispose();
    this.post.dispose();
    this.sceneTarget.dispose();
    this.blurA.dispose();
    this.blurB.dispose();
    this.renderer.dispose();
  }

  private channelUniform(channel: Channel): { value: number } {
    const u = this.uniforms;
    const p = this.post.uniforms;
    const map: Record<Channel, { value: number }> = {
      morph: u.uMorph,
      scatter: u.uScatter,
      light: u.uLight,
      repel: u.uRepel,
      scale: u.uPointScale,
      focus: u.uFocus,
      aperture: u.uAperture,
      fall: u.uFall,
      grain: p.uGrain,
      haze: p.uHaze,
      bloom: p.uBloomStrength,
    };
    return map[channel];
  }

  private pass(material: ShaderMaterial, target: WebGLRenderTarget | null) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.camera);
  }

  /**
   * Offline rendering: stop the realtime loop and draw frames on demand at
   * exact times, so a recording is smooth however slow the GPU is.
   */
  offline = false;

  /** Seconds since the field started. */
  get elapsed() {
    return (performance.now() - this.startTime) / 1000;
  }

  /** Draw the frame at `seconds` since start (offline mode). */
  renderAt(seconds: number) {
    this.frame(this.startTime + seconds * 1000);
  }

  private readonly loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    if (this.offline) {
      return;
    }
    const now = performance.now();
    // 60fps is plenty for drifting particles; on 120/144Hz screens this
    // halves the work.
    if (now - this.lastDraw < 1000 / 60 - 2) {
      return;
    }
    this.adapt(now - this.lastDraw);
    this.lastDraw = now;
    this.frame(now);
  };

  /**
   * Adaptive resolution: if frames keep arriving late, render at a lower
   * pixel density. Only ever steps down, and only after a sustained run.
   */
  private adapt(interval: number) {
    if (this.fixed || interval > 120 || this.quality >= QUALITY.length - 1) {
      return;
    }
    this.slowFrames =
      interval > 24 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
    if (this.slowFrames > 90) {
      this.slowFrames = 0;
      this.quality += 1;
      this.resize();
    }
  }

  private frame(now: number) {
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;

    for (const [channel, t] of this.tweens) {
      const p = Math.min(1, (now - t.start) / t.dur);
      this.channelUniform(channel).value =
        t.from + (t.to - t.from) * EASES[t.ease](p);
      if (p >= 1) {
        this.tweens.delete(channel);
        t.resolve();
      }
    }

    this.mouse.lerp(this.mouseTarget, 1 - Math.exp(-dt * 10));
    this.onFrame?.(dt);

    const time = this.timeOverride ?? (now - this.startTime) / 1000;

    // Handheld camera: a slow breath, nudged by the pointer or the phone.
    const cam = this.uniforms.uCam.value as Vector2;
    const hasMouse = this.mouseTarget.x < 50_000;
    const aimX =
      (hasMouse ? this.mouseTarget.x * 0.06 : 0) +
      this.tilt.x * 40 +
      Math.sin(time * 0.13) * 9;
    const aimY =
      (hasMouse ? this.mouseTarget.y * 0.06 : 0) +
      this.tilt.y * 40 +
      Math.cos(time * 0.17) * 6;
    cam.x += (aimX - cam.x) * (1 - Math.exp(-dt * 2));
    cam.y += (aimY - cam.y) * (1 - Math.exp(-dt * 2));

    const dolly = this.uniforms.uDolly as { value: number };
    dolly.value += (this.dollyTarget - dolly.value) * (1 - Math.exp(-dt * 3.2));

    const level = this.level?.() ?? 0;
    this.uniforms.uTime.value = time;
    this.uniforms.uAudio.value += (level - this.uniforms.uAudio.value) * 0.2;
    this.post.uniforms.uAudio.value = this.uniforms.uAudio.value;
    this.glitchLevel = this.glitchHold ?? this.glitchLevel * Math.exp(-dt * 7);
    this.post.uniforms.uGlitch.value = this.glitchLevel;
    this.post.uniforms.uTime.value = time;

    this.upload();
    this.renderer.setRenderTarget(this.sceneTarget);
    this.renderer.setClearColor(0x00_00_00, 1);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    const bw = this.blurA.width;
    const bh = this.blurA.height;
    this.blur.uniforms.uInput.value = this.sceneTarget.texture;
    this.blur.uniforms.uThreshold.value = 0.4;
    this.blur.uniforms.uStep.value.set(2.5 / bw, 0);
    this.pass(this.blur, this.blurA);
    this.blur.uniforms.uThreshold.value = 0;
    this.blur.uniforms.uInput.value = this.blurA.texture;
    this.blur.uniforms.uStep.value.set(0, 2.5 / bh);
    this.blur.uniforms.uHazePass.value = 1;
    this.blur.uniforms.uTime.value = this.uniforms.uTime.value;
    this.blur.uniforms.uAspect.value = bw / bh;
    this.pass(this.blur, this.blurB);
    this.blur.uniforms.uHazePass.value = 0;

    this.pass(this.post, null);
  }
}
