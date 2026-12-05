"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CanvasTexture,
  Group,
  LinearFilter,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Texture,
  WebGLRenderer,
} from "three";
import type { Receiver } from "./audio";
import { BEATS } from "./content";
import type { Field } from "./engine";
import { GridGame } from "./grid";
import { drawFrame, type Frame, FRAMES } from "./media-kit";
import { apply, DEFAULTS, kitSources, renderStill, type Saved } from "./og-lab";
import { BEAT_SPACING, journey, phrase } from "./phrase";
import { loadPortrait } from "./portrait";
import { Descent } from "./vihren";

/* Config ---------------------------------------------------------------- */

const LIVE = ["cycle", "descent", "grid", "journey"] as const;
type Live = (typeof LIVE)[number];

const DIRECTIONS = ["vertical", "horizontal"] as const;
type Direction = (typeof DIRECTIONS)[number];

const SIZES = {
  "1080p": { w: 1920, h: 1080 },
  og: { w: 1200, h: 630 },
  "4:3": { w: 1600, h: 1200 },
} as const;
type Size = keyof typeof SIZES;

export interface ShowcaseConfig {
  /** Camera distance from the wall. */
  distance: number;
  /** How far the wall drifts over one loop. */
  drift: number;
  /** Columns scroll up and down, or rows scroll left and right. */
  direction: Direction;
  /** How quickly depth falls into the dark. */
  fog: number;
  /** Brightness of the screens. */
  exposure: number;
  fov: number;
  frame: Frame;
  gap: number;
  cols: number;
  /** What the centre screen plays. */
  live: Live;
  /** Loop length in seconds (also the recording). */
  loop: number;
  /** Fastest lane, in wall-lengths per loop (lanes vary 1…speed). */
  speed: number;
  rows: number;
  seed: number;
  size: Size;
  /** In-plane rotation of the wall, degrees. */
  spin: number;
  /** Lean of the wall away from the camera, degrees. */
  tilt: number;
}

const BASE: ShowcaseConfig = {
  seed: 1,
  live: "descent",
  size: "1080p",
  frame: "hud",
  cols: 7,
  rows: 9,
  gap: 0.12,
  tilt: 52,
  spin: -32,
  distance: 4.6,
  fov: 34,
  drift: 0.35,
  fog: 0.45,
  exposure: 1.5,
  direction: "vertical",
  speed: 3,
  loop: 12,
};

/** Every continuous knob, with bounds that keep the wall on screen. */
const KNOBS: [keyof ShowcaseConfig, number, number, number][] = [
  ["cols", 3, 12, 1],
  ["rows", 3, 12, 1],
  ["gap", 0.02, 0.4, 0.01],
  ["tilt", 0, 70, 1],
  ["spin", -60, 60, 1],
  ["distance", 2.2, 9, 0.1],
  ["fov", 18, 60, 1],
  ["drift", 0, 1.2, 0.05],
  ["fog", 0, 1, 0.05],
  ["exposure", 0.6, 3, 0.05],
  ["speed", 1, 5, 1],
  ["loop", 6, 24, 1],
];

/* Determinism ------------------------------------------------------------ */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d_2b_79_f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A stable 0…1 hash of two integers, for per-tile, per-cycle choices. */
function hash(a: number, b: number) {
  let h =
    Math.imul(a ^ 0x9e_37_79_b9, 0x85_eb_ca_6b) ^ Math.imul(b, 0xc2_b2_ae_35);
  h = Math.imul(h ^ (h >>> 13), 0x27_d4_eb_2f);
  return ((h ^ (h >>> 15)) >>> 0) / 4_294_967_296;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 0 → 1 → 0 over one loop: scroll down, then back up. */
const sweep = (t: number, loop: number) =>
  0.5 - 0.5 * Math.cos((t / loop) * Math.PI * 2);

/* The wall --------------------------------------------------------------- */

const TILE_ASPECT = 1200 / 630;

const tileVertex = /* glsl */ `
varying vec2 vUv;
varying float vDepth;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

const tileFragment = /* glsl */ `
uniform sampler2D map;
uniform float opacity;
uniform float flip;
uniform float near;
uniform float fogAmount;
uniform float exposure;
varying vec2 vUv;
varying float vDepth;
void main() {
  vec2 uv = vec2(vUv.x, mix(vUv.y, 1.0 - vUv.y, flip));
  vec3 c = texture2D(map, uv).rgb;
  // Depth falls away into the dark.
  float fog = exp(-max(0.0, vDepth - near) * fogAmount);
  float a = opacity * fog;
  // Screens are dark pages; lift them so they read at a distance.
  gl_FragColor = vec4(min(c * exposure, 1.0) * a, a);
}
`;

interface Tile {
  /** Position along its lane at t = 0, in lane units (0…lane length). */
  along: number;
  /** Position across the lanes (fixed). */
  across: number;
  /** Which lane: a column when vertical, a row when horizontal. */
  lane: number;
  live: boolean;
  material: ShaderMaterial;
  mesh: Mesh;
  /** Pick from the stills, fixed for this tile. */
  still: number;
}

/** A 2D canvas: the live field with the site's interface drawn over it. */
function liveSurface() {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 630;
  return canvas;
}

/* Live scenes ------------------------------------------------------------ */

interface LiveScene {
  station: "home" | "grid" | "vihren";
  /** Advance to time t (seconds into the loop) before the field renders. */
  step: (t: number) => void;
  stop: () => void;
}

const silent = { play: () => undefined } as unknown as Receiver;

async function startLive(
  field: Field,
  config: ShowcaseConfig
): Promise<LiveScene> {
  field.setFrameHook(null);
  field.setDollyRange(0);
  apply(field, { ...DEFAULTS, seed: config.seed });
  field.timeOverride = null;
  const L = config.loop;

  if (config.live === "descent") {
    const d = await Descent.create(field);
    d.progress = 0;
    d.target = 0;
    field.setTargets(d.targets(), true);
    return {
      station: "vihren",
      step: (t) => {
        const p = 0.04 + 0.96 * sweep(t, L);
        d.progress = p;
        d.target = p;
        d.step(0, true);
        field.uniforms.uFall.value = 9 + 30 * p;
      },
      stop: () => undefined,
    };
  }

  if (config.live === "grid") {
    const game = new GridGame(
      field,
      silent,
      () => undefined,
      () => undefined
    );
    field.setTargets(game.targets(), true);
    field.uniforms.uPointScale.value = 1.5;
    game.start();
    return {
      station: "grid",
      step: (t) => {
        // Set the quote, hold it registered, then break it on the way back.
        const want = Math.min(1, sweep(t, L) * 1.25);
        game.scroll(want - game.requested);
      },
      stop: () => game.stop(),
    };
  }

  if (config.live === "journey") {
    const cloud = await loadPortrait();
    const beats = BEATS.map((b, i) => ({
      ...b,
      depth: (i + 1) * BEAT_SPACING,
      portrait: b.portrait ? cloud : undefined,
    }));
    const travel = BEAT_SPACING * BEATS.length;
    field.setDollyRange(travel);
    field.setTargets(journey(field, beats).targets, true);
    return {
      station: "home",
      step: (t) => field.travelTo(travel * sweep(t, L)),
      stop: () => field.setDollyRange(0),
    };
  }

  // Cycle: the intro's lines condensing out of the dust and blowing away.
  const lines = [["I'm Matt."], ["Design engineer."], ["uixmat"]];
  const segment = L / lines.length;
  let shown = -1;
  return {
    station: "home",
    step: (t) => {
      const k = Math.floor(t / segment) % lines.length;
      const u = (t % segment) / segment;
      if (k !== shown) {
        shown = k;
        field.setTargets(phrase(field, lines[k], { maxSize: 0.24 }));
      }
      field.uniforms.uMorph.value = smooth(0, 0.45, u);
      field.uniforms.uScatter.value =
        u < 0.5 ? 1 - smooth(0, 0.42, u) : smooth(0.72, 1, u);
      field.uniforms.uFocus.value = 240 * field.uniforms.uScatter.value;
    },
    stop: () => undefined,
  };
}

/* The lab ---------------------------------------------------------------- */

interface Still {
  name: string;
  texture: Texture;
}

/**
 * The showcase: a wall of the site's screens in perspective, fading in and
 * out while the camera drifts, with the live particle field playing one of
 * the scroll animations at its centre. Output is a pure function of the
 * config and the time, so recordings render offline and loop seamlessly.
 */
export function Showcase() {
  const out = useRef<HTMLCanvasElement>(null);
  const fieldCanvas = useRef<HTMLCanvasElement>(null);
  const [field, setField] = useState<Field | null>(null);
  const [config, setConfig] = useState<ShowcaseConfig>(BASE);
  const [stills, setStills] = useState<Still[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("showcase");
  const [saved, setSaved] = useState<
    { config: ShowcaseConfig; name: string }[]
  >([]);
  const stage = useRef<{
    camera: PerspectiveCamera;
    group: Group;
    live: CanvasTexture;
    liveCanvas: HTMLCanvasElement;
    renderer: WebGLRenderer;
    scene: Scene;
    tiles: Tile[];
  } | null>(null);
  const liveScene = useRef<LiveScene | null>(null);

  // The particle field (offscreen) and the wall's renderer.
  useEffect(() => {
    let f: Field | null = null;
    let cancelled = false;
    import("./engine").then(({ Field }) => {
      if (cancelled || !fieldCanvas.current) {
        return;
      }
      f = new Field(fieldCanvas.current, {
        width: 1200,
        height: 630,
        pixelRatio: 1,
        preserveDrawingBuffer: true,
      });
      setField(f);
    });
    fetch("/lab/og/api?showcase")
      .then((r) => r.json())
      .then(setSaved)
      .catch(() => undefined);
    return () => {
      cancelled = true;
      f?.dispose();
    };
  }, []);

  // The media kit's shots, rendered once with the interface, as textures.
  useEffect(() => {
    if (!field) {
      return;
    }
    let cancelled = false;
    (async () => {
      setBusy(true);
      const saved: Saved[] = await fetch("/lab/og/api")
        .then((r) => r.json())
        .catch(() => []);
      const sources = kitSources(saved);
      const made: Still[] = [];
      for (const [i, source] of sources.entries()) {
        if (cancelled) {
          return;
        }
        setStatus(`Rendering screen ${i + 1} of ${sources.length}…`);
        const data = await renderStill(
          field,
          { ...source.config, frame: config.frame },
          source.name
        );
        if (!data) {
          continue;
        }
        const bitmap = await createImageBitmap(
          new Blob([data as Uint8Array<ArrayBuffer>])
        );
        const texture = new Texture(bitmap);
        texture.minFilter = LinearFilter;
        texture.generateMipmaps = false;
        texture.needsUpdate = true;
        made.push({ name: source.name, texture });
      }
      if (!cancelled) {
        setStills(made);
        setStatus(`${made.length} screens ready.`);
        setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [field, config.frame]);

  // Build the wall whenever its layout changes.
  useEffect(() => {
    const canvas = out.current;
    if (!canvas) {
      return;
    }
    const { w, h } = SIZES[config.size];
    const renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      preserveDrawingBuffer: true,
      alpha: false,
    });
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    renderer.setClearColor(0x01_01_02, 1);
    const scene = new Scene();
    const camera = new PerspectiveCamera(config.fov, w / h, 0.1, 100);
    camera.position.set(0, 0, config.distance);
    const group = new Group();
    scene.add(group);

    const liveCanvas = liveSurface();
    const live = new CanvasTexture(liveCanvas);
    live.minFilter = LinearFilter;

    const random = mulberry32(config.seed);
    const tiles: Tile[] = [];
    const geometry = new PlaneGeometry(TILE_ASPECT, 1);
    const vertical = config.direction === "vertical";
    const stepX = TILE_ASPECT + config.gap;
    const stepY = 1 + config.gap;
    // Each lane carries one live screen at a random slot, so the particle
    // field is always somewhere in view while everything moves.
    const lanes = vertical ? config.cols : config.rows;
    const slots = vertical ? config.rows : config.cols;
    const liveSlot = Array.from({ length: lanes }, () =>
      Math.floor(random() * slots)
    );
    for (let lane = 0; lane < lanes; lane += 1) {
      for (let slot = 0; slot < slots; slot += 1) {
        const isLive = slot === liveSlot[lane];
        const material = new ShaderMaterial({
          vertexShader: tileVertex,
          fragmentShader: tileFragment,
          transparent: true,
          depthWrite: false,
          uniforms: {
            map: { value: isLive ? live : null },
            opacity: { value: 0 },
            flip: { value: isLive ? 0 : 1 },
            near: { value: config.distance * 0.7 },
            fogAmount: { value: config.fog * 0.5 },
            exposure: { value: config.exposure },
          },
        });
        const mesh = new Mesh(geometry, material);
        group.add(mesh);
        tiles.push({
          mesh,
          material,
          lane,
          along: slot,
          across: (lane - (lanes - 1) / 2) * (vertical ? stepX : stepY),
          live: isLive,
          still: Math.floor(random() * 1000),
        });
      }
    }
    stage.current = { renderer, scene, camera, group, tiles, live, liveCanvas };
    return () => {
      stage.current = null;
      geometry.dispose();
      for (const t of tiles) {
        t.material.dispose();
      }
      live.dispose();
      renderer.dispose();
    };
  }, [
    config.size,
    config.cols,
    config.rows,
    config.gap,
    config.direction,
    config.fov,
    config.distance,
    config.fog,
    config.exposure,
    config.seed,
  ]);

  /** Draw the wall at time t (seconds into the loop). */
  const draw = useCallback(
    (t: number) => {
      const s = stage.current;
      if (!s) {
        return;
      }
      const { group, tiles, renderer, scene, camera, live, liveCanvas } = s;
      const L = config.loop;
      const phase = (t / L) * Math.PI * 2;
      group.rotation.set(
        (-config.tilt * Math.PI) / 180,
        0,
        (config.spin * Math.PI) / 180
      );
      // The camera drifts along an ellipse over one loop.
      group.position.set(
        Math.sin(phase) * config.drift,
        Math.sin(phase * 2) * config.drift * 0.35,
        0
      );

      // Lanes slide at different whole-number speeds, alternating direction,
      // so after one loop every lane is exactly where it started.
      const vertical = config.direction === "vertical";
      const slots = vertical ? config.rows : config.cols;
      const step = vertical ? 1 + config.gap : TILE_ASPECT + config.gap;
      const length = slots * step;
      for (const tile of tiles) {
        const u = tile.material.uniforms;
        const speed =
          (1 + Math.floor(hash(tile.lane + 3, config.seed) * config.speed)) *
          (tile.lane % 2 === 0 ? 1 : -1);
        const travel = (t / L) * speed * length;
        const raw = tile.along * step + travel;
        const pos = (((raw % length) + length) % length) - length / 2;
        if (vertical) {
          tile.mesh.position.set(tile.across, -pos, 0);
        } else {
          tile.mesh.position.set(pos, -tile.across, 0);
        }
        if (tile.live) {
          u.opacity.value = 1;
          continue;
        }
        if (stills.length === 0) {
          u.opacity.value = 0;
          continue;
        }
        u.opacity.value = 1;
        u.map.value = stills[tile.still % stills.length].texture;
      }

      // The live screen: the field plus the site's interface.
      const ctx = liveCanvas.getContext("2d");
      if (ctx && field) {
        ctx.drawImage(field.canvas, 0, 0, 1200, 630);
        drawFrame(ctx, 1200, 630, {
          caption: "uixmat.dev",
          frame: config.frame,
          role: Math.floor(t / 4) % 2,
          station: liveScene.current?.station ?? "home",
        });
        live.needsUpdate = true;
      }
      camera.fov = config.fov;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    },
    [config, stills, field]
  );

  // Start the live scene whenever it (or the loop length) changes.
  useEffect(() => {
    if (!field || busy) {
      return;
    }
    let cancelled = false;
    startLive(field, config).then((scene) => {
      if (cancelled) {
        scene.stop();
        return;
      }
      liveScene.current = scene;
    });
    return () => {
      cancelled = true;
      liveScene.current?.stop();
      liveScene.current = null;
    };
  }, [field, busy, config.live, config.loop, config.seed]);

  // Live preview: real time, looping.
  useEffect(() => {
    if (busy) {
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const t = ((now - t0) / 1000) % config.loop;
      liveScene.current?.step(t);
      draw(t);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [busy, draw, config.loop]);

  const set = <K extends keyof ShowcaseConfig>(
    key: K,
    value: ShowcaseConfig[K]
  ) => setConfig((c) => ({ ...c, [key]: value }));

  const save = useCallback(async () => {
    navigator.clipboard
      ?.writeText(JSON.stringify(config, null, 2))
      .catch(() => undefined);
    const res = await fetch("/lab/og/api?showcase", {
      method: "POST",
      body: JSON.stringify({ name, config }),
    });
    const json = (await res.json()) as {
      path: string;
      saved: { config: ShowcaseConfig; name: string }[];
    };
    setSaved(json.saved);
    setStatus(`Saved "${name}" to ${json.path} (and copied it).`);
  }, [config, name]);

  /**
   * Record one loop plus a crossfade tail offline, frame by frame, then let
   * the dev server stitch the seam and encode MP4 at the chosen size.
   */
  const record = useCallback(async () => {
    if (!(field && stage.current)) {
      return;
    }
    setBusy(true);
    const fps = 30;
    const fade = 1.5;
    const total = Math.round((config.loop + fade) * fps);
    const { w, h } = SIZES[config.size];
    const scene = await startLive(field, config);
    liveScene.current = scene;
    field.offline = true;
    try {
      await fetch("/lab/og/api?frames=start", { method: "POST" });
      const base = field.elapsed;
      for (let k = 0; k < total; k += 1) {
        const t = k / fps;
        scene.step(t % config.loop);
        field.renderAt(base + t);
        draw(t);
        const blob = await new Promise<Blob | null>((r) =>
          stage.current?.renderer.domElement.toBlob(r, "image/jpeg", 0.92)
        );
        if (blob) {
          await fetch(`/lab/og/api?frames=${k}`, {
            method: "POST",
            body: blob,
          });
        }
        setStatus(`Rendering frame ${k + 1} of ${total}…`);
      }
    } finally {
      field.offline = false;
      scene.stop();
    }
    setStatus("Stitching the loop and encoding…");
    const res = await fetch(
      `/lab/og/api?encode=${name}&fps=${fps}&loop=${config.loop}&fade=${fade}&w=${w}&h=${h}`,
      { method: "POST" }
    );
    const json = (await res.json()) as { video: string };
    setStatus(`Saved ${json.video} (public${json.video})`);
    setBusy(false);
  }, [field, config, draw, name]);

  const { w, h } = SIZES[config.size];

  return (
    <main className="min-h-dvh bg-black p-6 font-mono text-[12px] text-[oklch(0.8_0_0)]">
      <canvas className="hidden" ref={fieldCanvas} />
      <div className="flex flex-col gap-6 xl:flex-row">
        <div className="flex flex-col gap-3">
          <canvas
            className="w-full max-w-[1280px] cursor-pointer rounded-md border border-white/10"
            onClick={() => set("seed", Math.floor(Math.random() * 1_000_000))}
            ref={out}
            style={{ aspectRatio: `${w} / ${h}` }}
          />
          <p className="text-[oklch(0.55_0_0)]">
            seed {config.seed} · click the canvas for a new wall · {w}×{h} ·{" "}
            {config.loop}s loop
          </p>
          <div className="flex flex-wrap gap-2">
            {saved.map((s) => (
              <button
                className="rounded border border-white/15 px-2 py-1 hover:bg-white/10"
                key={s.name}
                onClick={() => {
                  setConfig({ ...BASE, ...s.config });
                  setName(s.name);
                }}
                type="button"
              >
                {s.name}
              </button>
            ))}
          </div>
          <p className="text-[oklch(0.65_0.1_150)]">{status}</p>
        </div>

        <div className="flex w-full max-w-[320px] flex-col gap-3">
          <Tabs
            label="live"
            onPick={(v) => set("live", v)}
            options={LIVE}
            value={config.live}
          />
          <Tabs
            label="move"
            onPick={(v) => set("direction", v)}
            options={DIRECTIONS}
            value={config.direction}
          />
          <Tabs
            label="size"
            onPick={(v) => set("size", v)}
            options={Object.keys(SIZES) as Size[]}
            value={config.size}
          />
          <Tabs
            label="frame"
            onPick={(v) => set("frame", v)}
            options={FRAMES}
            value={config.frame}
          />
          {KNOBS.map(([key, min, max, step]) => (
            <label className="flex flex-col gap-1" key={key}>
              <span className="flex justify-between">
                {key}
                <span className="text-[oklch(0.55_0_0)]">
                  {String(config[key])}
                </span>
              </span>
              <input
                max={max}
                min={min}
                onChange={(e) => set(key, Number(e.target.value) as never)}
                step={step}
                type="range"
                value={config[key] as number}
              />
            </label>
          ))}
          <label className="flex flex-col gap-1">
            save as
            <input
              className="rounded border border-white/15 bg-transparent px-2 py-1"
              onChange={(e) =>
                setName(e.target.value.replace(/[^a-z0-9-]/gi, ""))
              }
              value={name}
            />
          </label>
          <div className="flex gap-2">
            <button
              className="flex-1 rounded bg-white px-3 py-2 text-black"
              onClick={save}
              type="button"
            >
              Save config
            </button>
            <button
              className="flex-1 rounded bg-[oklch(0.55_0.22_285)] px-3 py-2 text-white disabled:opacity-40"
              disabled={busy || !field}
              onClick={record}
              type="button"
            >
              Record MP4
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}

function Tabs<T extends string>({
  label,
  options,
  value,
  onPick,
}: {
  label: string;
  onPick: (v: T) => void;
  options: readonly T[];
  value: T;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="mr-1 text-[oklch(0.55_0_0)]">{label}</span>
      {options.map((o) => (
        <button
          className={`rounded px-2 py-1 ${value === o ? "bg-white text-black" : "border border-white/15"}`}
          key={o}
          onClick={() => onPick(o)}
          type="button"
        >
          {o}
        </button>
      ))}
    </div>
  );
}
