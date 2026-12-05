"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { siX } from "simple-icons";
import { QUOTES } from "./content";
import type { Field } from "./engine";
import { condense, dissolve, phrase, widthAt } from "./phrase";
import { loadPortrait, turn } from "./portrait";
import {
  emptyTargets,
  placeDust,
  sampleIcon,
  sampleText,
  type Targets,
  toTargets,
} from "./sample";
import { snowChart } from "./snow";
import {
  download,
  drawFrame,
  type Frame,
  FRAMES,
  stationFor,
  zip,
} from "./media-kit";
import { Descent } from "./vihren";

/** Output sizes: the OG card, and a 4:3 for feeds that crop to it. */
const FORMATS = {
  og: { w: 1200, h: 630, label: "1200×630" },
  "4:3": { w: 1600, h: 1200, label: "1600×1200" },
} as const;
export type Format = keyof typeof FORMATS;

// The current output size. The render functions read these at call time;
// setFormatSize() switches them together with the field's own size.
let W: number = FORMATS.og.w;
let H: number = FORMATS.og.h;

export function setFormatSize(field: Field, format: Format) {
  W = FORMATS[format].w;
  H = FORMATS[format].h;
  field.setSize(W, H);
}
const MODES = [
  "line",
  "x",
  "grid",
  "portrait",
  "snow",
  "vihren",
  "loop",
] as const;
type Mode = (typeof MODES)[number];

export interface OgConfig {
  aperture: number;
  bloom: number;
  camX: number;
  camY: number;
  caption: string;
  focus: number;
  /** How much of the site's interface is drawn over the frame. */
  frame: Frame;
  glitch: number;
  grain: number;
  haze: number;
  /** Loop length in seconds for the "loop" og:video. */
  loop: number;
  mode: Mode;
  /** Descent progress for "vihren" and "loop" (0 orbit … 1 ridge). */
  progress: number;
  /** Which reading of the role line shows (0 Design Engineer, 1 Head of Product). */
  role: number;
  /** How far behind the type the ridge sits ("loop"), in px of depth. */
  ridge: number;
  /** Ridge height offset ("loop"). */
  ridgeY: number;
  scale: number;
  scatter: number;
  seed: number;
  /** Camera sway over one loop ("loop"). */
  sway: number;
  text: string;
  time: number;
  /** Portrait turn in radians. */
  yaw: number;
  /** Camera zoom on the scene (not the dust), about (zoomX, zoomY). */
  zoom: number;
  /** Zoom centre as a share of the frame from the middle, −0.5…0.5. */
  zoomX: number;
  zoomY: number;
}

export const DEFAULTS: OgConfig = {
  mode: "line",
  frame: "hud",
  role: 0,
  seed: 1,
  text: "I'm Matt.",
  caption: "uixmat.dev",
  scatter: 0.06,
  focus: 0,
  aperture: 0.022,
  bloom: 0.8,
  haze: 0.6,
  grain: 0.045,
  glitch: 0,
  scale: 1,
  time: 12,
  camX: 0,
  camY: 0,
  yaw: 0.35,
  progress: 1,
  ridge: -520,
  ridgeY: -40,
  sway: 0.5,
  loop: 9,
  zoom: 1,
  zoomX: 0,
  zoomY: 0,
};

/** Every knob with tested bounds. */
const KNOBS: [keyof OgConfig, number, number, number][] = [
  ["scatter", 0, 1, 0.01],
  ["focus", -400, 400, 5],
  ["aperture", 0, 0.06, 0.001],
  ["bloom", 0, 2.5, 0.05],
  ["haze", 0, 1.5, 0.05],
  ["grain", 0, 0.15, 0.005],
  ["glitch", 0, 1, 0.01],
  ["scale", 0.6, 2, 0.05],
  ["time", 0, 120, 0.5],
  ["camX", -1, 1, 0.05],
  ["camY", -1, 1, 0.05],
  ["yaw", -1.2, 1.2, 0.05],
  ["progress", 0, 1, 0.01],
  ["role", 0, 1, 1],
  ["ridge", -1400, 200, 10],
  ["ridgeY", -300, 300, 5],
  ["sway", 0, 1, 0.05],
  ["loop", 4, 16, 0.5],
  ["zoom", 0.5, 3, 0.05],
  ["zoomX", -0.5, 0.5, 0.01],
  ["zoomY", -0.5, 0.5, 0.01],
];

/** Crossfade, in seconds, that stitches the loop's end back into its start. */
const LOOP_FADE = 1.5;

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

/** Run `fn` with Math.random replaced by a seeded PRNG, so renders reproduce. */
export function withSeed<T>(seed: number, fn: () => T): T {
  const original = Math.random;
  Math.random = mulberry32(seed);
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

function portraitTargets(
  field: Field,
  cloud: Float32Array,
  yaw: number
): Targets {
  const t = emptyTargets(field.n);
  t.color = new Float32Array(field.n * 4);
  const count = Math.floor(field.n * 0.4);
  const S = H * 0.78;
  const points = cloud.length / 6;
  for (let i = 0; i < field.n; i += 1) {
    if (i >= count) {
      placeDust(t, i, W, H);
      continue;
    }
    const p = Math.floor(Math.random() * points) * 6;
    const [x, y, z] = turn(
      (cloud[p] + (Math.random() - 0.5) / 180) * S,
      (cloud[p + 1] + (Math.random() - 0.5) / 180) * S,
      cloud[p + 2] * S * 0.55,
      yaw,
      0
    );
    t.xy[i * 2] = x + W * 0.22;
    t.xy[i * 2 + 1] = y + H * 0.04;
    t.z[i] = z;
    const peak = Math.max(cloud[p + 3], cloud[p + 4], cloud[p + 5], 1e-4);
    t.alpha[i] = 0.1 + peak * 1.15;
    for (let c = 0; c < 3; c += 1) {
      t.color[i * 4 + c] = Math.min(1, (cloud[p + 3 + c] / peak) * 0.95);
    }
    t.color[i * 4 + 3] = 1;
  }
  return t;
}

interface Built {
  descent: Descent | null;
  targets: Targets;
  /** Particles [0, text) carry the type in "loop"; the ridge starts after. */
  text: number;
}

/** The type in focus, Vihren's ridge drifting behind it out of focus. */
function loopTargets(field: Field, d: Descent, config: OgConfig): Built {
  d.progress = config.progress;
  d.target = config.progress;
  d.zOffset = config.ridge;
  d.yOffset = config.ridgeY;
  const t = d.targets();
  const weight = 560;
  const size = Math.min(
    H * 0.26,
    (100 * W * 0.72) / widthAt(config.text, 100, weight)
  );
  const sample = sampleText({
    blocks: [config.text],
    w: W,
    h: H,
    size,
    weight,
    maxWidth: W * 0.9,
    step: 2,
    centerY: H * 0.05,
  });
  // The map-line particles are off-screen at the ridge, so the type takes them.
  const text = Math.min(d.lines, Math.max(sample.count * 2, 6000));
  for (let i = 0; i < text; i += 1) {
    // Every point once, then repeats for density.
    const pick =
      sample.count <= text && i < sample.count
        ? i
        : Math.floor(Math.random() * sample.count);
    t.xy[i * 2] = sample.xy[pick * 2];
    t.xy[i * 2 + 1] = sample.xy[pick * 2 + 1];
    t.z[i] = 0;
    t.alpha[i] = sample.weight[pick] * 1.2;
    t.drift[i] = 0;
  }
  return { targets: t, descent: d, text };
}

/**
 * Targets for a config, then the camera zoom: everything solid is scaled
 * about the zoom centre so a detail fills the frame; the dust stays put.
 * (The loop's ridge is re-placed every frame, so zoom only holds its type.)
 */
async function buildTargets(field: Field, config: OgConfig): Promise<Built> {
  const built = await buildScene(field, config);
  const zoom = config.zoom ?? 1;
  if (zoom !== 1) {
    const { targets: t } = built;
    const cx = (config.zoomX ?? 0) * W;
    const cy = (config.zoomY ?? 0) * H;
    for (let i = 0; i < field.n; i += 1) {
      if (t.drift[i] > 0) {
        continue;
      }
      t.xy[i * 2] = (t.xy[i * 2] - cx) * zoom;
      t.xy[i * 2 + 1] = (t.xy[i * 2 + 1] - cy) * zoom;
    }
  }
  return built;
}

async function buildScene(field: Field, config: OgConfig): Promise<Built> {
  const cloud = config.mode === "portrait" ? await loadPortrait() : null;
  const descent =
    config.mode === "vihren" || config.mode === "loop"
      ? await Descent.create(field)
      : null;
  return withSeed(config.seed, () => {
    field.reseed();
    const plain = (targets: Targets): Built => ({ targets, descent, text: 0 });
    switch (config.mode) {
      case "line":
        return plain(phrase(field, [config.text], { maxSize: 0.26 }));
      case "x":
        return plain(
          toTargets(
            sampleIcon(siX.path, W, H, H * 0.62, 2),
            field.n,
            W,
            H,
            0.12
          )
        );
      case "grid":
        return plain(
          toTargets(
            sampleText({
              blocks: [QUOTES.grid.text],
              w: W,
              h: H,
              size: 52,
              step: 4,
              weight: 480,
              tracking: 0.01,
              leading: 1.28,
              maxWidth: W * 0.82,
              jitter: false,
            }),
            field.n,
            W,
            H,
            0.2
          )
        );
      case "portrait":
        return plain(portraitTargets(field, cloud as Float32Array, config.yaw));
      case "snow":
        return plain(snowChart(field));
      case "loop":
        return loopTargets(field, descent as Descent, config);
      default: {
        const d = descent as Descent;
        d.progress = config.progress;
        d.target = config.progress;
        return plain(d.targets());
      }
    }
  });
}

/**
 * One loop of the "loop" composition at time t: the camera sways and the
 * view breathes a little higher over the ridge and back. Every motion is a
 * whole cycle of the loop, and the recording's tail is crossfaded into its
 * head, so the video repeats without a seam.
 */
function loopMotion(field: Field, built: Built, config: OgConfig) {
  const d = built.descent as Descent;
  let t = 0;
  field.setFrameHook((dt) => {
    t += dt;
    const phase = (t / config.loop) * Math.PI * 2;
    const p = config.progress - 0.05 * (1 - Math.cos(phase)) * 0.5;
    d.progress = p;
    d.target = p;
    d.step(0, true, built.text);
    field.setTilt(
      config.camX + Math.sin(phase) * config.sway,
      config.camY + Math.sin(phase * 2) * config.sway * 0.3
    );
  });
}

export function apply(field: Field, config: OgConfig) {
  const u = field.uniforms;
  u.uMorph.value = 1;
  u.uScatter.value = config.scatter;
  u.uFocus.value = config.focus;
  u.uAperture.value = config.aperture;
  u.uPointScale.value = config.scale;
  u.uRepel.value = 0;
  u.uLight.value = 0;
  field.tween("bloom", config.bloom, 0);
  field.tween("haze", config.haze, 0);
  field.tween("grain", config.grain, 0);
  field.glitchHold = config.glitch;
  field.timeOverride = config.time;
  field.setTilt(config.camX, config.camY);
  field.pointer(null);
}

/** The WebGL frame with the site's interface drawn over it. */
function composite(field: Field, config: OgConfig, name: string) {
  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  const ctx = out.getContext("2d");
  if (ctx) {
    ctx.drawImage(field.canvas, 0, 0, W, H);
    drawFrame(ctx, W, H, {
      caption: config.caption,
      frame: config.frame ?? "hud",
      role: config.role ?? 0,
      station: stationFor(name, config.mode),
    });
  }
  return out;
}

function exportPng(field: Field, config: OgConfig, name: string) {
  return composite(field, config, name).toDataURL("image/png");
}

/**
 * One still, deterministically: build the config's targets, then draw a
 * second and a half of frames offline at the config's frozen time so the
 * camera settles exactly where it would, however slow the GPU.
 */
export async function renderStill(
  field: Field,
  config: OgConfig,
  name: string
) {
  const built = await buildTargets(field, config);
  field.setFrameHook(null);
  field.setTargets(built.targets, true);
  apply(field, config);
  if (config.mode === "loop") {
    loopMotion(field, built, config);
  }
  field.offline = true;
  try {
    const base = field.elapsed;
    for (let k = 0; k < 45; k += 1) {
      field.renderAt(base + k / 30);
    }
    const blob = await new Promise<Blob | null>((r) =>
      composite(field, config, name).toBlob(r, "image/png")
    );
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } finally {
    field.offline = false;
  }
}

const FPS = 30;

/**
 * The loop, rendered offline: every frame drawn at an exact time and sent to
 * the dev server as a JPEG, then stitched into a seamless MP4 with ffmpeg.
 * Smooth however slow the machine is.
 */
async function recordLoop(
  field: Field,
  config: OgConfig,
  status: (s: string) => void
) {
  const built = await buildTargets(field, config);
  field.setFrameHook(null);
  field.setTargets(built.targets, true);
  apply(field, config);
  field.timeOverride = null;
  field.glitchHold = null;
  loopMotion(field, built, config);
  field.offline = true;
  const total = Math.round((config.loop + LOOP_FADE) * FPS);
  const warm = FPS; // let the camera settle before the first kept frame
  const base = field.elapsed;
  try {
    await fetch("/lab/og/api?frames=start", { method: "POST" });
    for (let k = -warm; k < total; k += 1) {
      field.renderAt(base + (k + warm) / FPS);
      if (k < 0) {
        continue;
      }
      const blob = await new Promise<Blob | null>((r) =>
        field.canvas.toBlob(r, "image/jpeg", 0.94)
      );
      if (blob) {
        await fetch(`/lab/og/api?frames=${k}`, { method: "POST", body: blob });
      }
      status(`Rendering frame ${k + 1} of ${total}…`);
    }
  } finally {
    field.offline = false;
  }
  status("Stitching the loop and converting to MP4…");
  const res = await fetch(
    `/lab/og/api?encode=transmission&fps=${FPS}&loop=${config.loop}&fade=${LOOP_FADE}`,
    { method: "POST" }
  );
  const json = (await res.json()) as { video: string };
  status(`Saved ${json.video}`);
}

/**
 * The media kit's shot list: a tour of the site at OG size. Saved configs
 * with the same name replace a shot, and any other saved config is added.
 */
const SHOTS: { config: Partial<OgConfig>; name: string }[] = [
  { name: "home", config: { mode: "line", text: "I'm Matt." } },
  {
    name: "role",
    config: {
      mode: "line",
      text: "Design engineer. Head of Product at Cal.com.",
    },
  },
  {
    name: "europe",
    config: { mode: "vihren", progress: 0, aperture: 0.01, bloom: 1 },
  },
  {
    name: "balkans",
    config: { mode: "vihren", progress: 0.28, aperture: 0.012, bloom: 1 },
  },
  { name: "pirin", config: { mode: "vihren", progress: 0.94, camX: 0.4 } },
  { name: "ridge", config: { mode: "vihren", progress: 1 } },
  {
    name: "snow",
    config: { mode: "snow", caption: "Snowfall at Bansko · 2000 m" },
  },
  { name: "grid", config: { mode: "grid" } },
  {
    name: "grid-close",
    config: { mode: "grid", zoom: 2.4, zoomX: 0.06, zoomY: 0.02, scale: 1.8 },
  },
  { name: "portrait", config: { mode: "portrait", yaw: 0.3 } },
  { name: "x", config: { mode: "x" } },
  { name: "describe", config: { mode: "line", text: "Describe the problem." } },
];

/** Shots plus saved configs, saved ones winning on a shared name. */
export function kitSources(saved: Saved[]) {
  const byName = new Map(saved.map((s) => [s.name, s.config]));
  const list = SHOTS.map((shot) => ({
    name: shot.name,
    config: { ...DEFAULTS, ...shot.config, ...(byName.get(shot.name) ?? {}) },
  }));
  for (const s of saved) {
    if (!SHOTS.some((shot) => shot.name === s.name)) {
      list.push({ name: s.name, config: { ...DEFAULTS, ...s.config } });
    }
  }
  return list;
}

export interface Saved {
  config: OgConfig;
  name: string;
}

/**
 * OG generator. Output is a pure function of the config (seed included).
 * Click the canvas for a new seed; knobs re-render live; Save writes the
 * config to og-configs.json and the PNG to /public/og/<name>.png.
 */
export function OgLab() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [field, setField] = useState<Field | null>(null);
  const [config, setConfig] = useState<OgConfig>(DEFAULTS);
  const [name, setName] = useState("home");
  const [saved, setSaved] = useState<Saved[]>([]);
  const [status, setStatus] = useState("");
  const [recording, setRecording] = useState(false);
  const [variations, setVariations] = useState(3);
  /** Kit output size(s); the preview shows the first. */
  const [format, setFormat] = useState<Format | "both">("og");
  const preview: Format = format === "both" ? "og" : format;
  const overlay = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let f: Field | null = null;
    let cancelled = false;
    import("./engine").then(({ Field }) => {
      if (cancelled || !canvas.current) {
        return;
      }
      f = new Field(canvas.current, {
        width: W,
        height: H,
        pixelRatio: 1,
        preserveDrawingBuffer: true,
      });
      setField(f);
    });
    fetch("/lab/og/api")
      .then((r) => r.json())
      .then((s: Saved[]) => setSaved(s))
      .catch(() => undefined);
    return () => {
      cancelled = true;
      f?.dispose();
    };
  }, []);

  // Re-render on every config change.
  useEffect(() => {
    if (!field || recording) {
      return;
    }
    let stale = false;
    setFormatSize(field, preview);
    buildTargets(field, config).then((built) => {
      if (stale) {
        return;
      }
      field.setFrameHook(null);
      field.setTargets(built.targets, true);
      apply(field, config);
      if (config.mode === "loop") {
        loopMotion(field, built, config);
      }
    });
    return () => {
      stale = true;
    };
  }, [field, config, recording, preview]);

  const set = <K extends keyof OgConfig>(key: K, value: OgConfig[K]) =>
    setConfig((c) => ({ ...c, [key]: value }));

  // The interface, previewed live over the canvas exactly as it's exported.
  useEffect(() => {
    const el = overlay.current;
    const ctx = el?.getContext("2d");
    if (!(el && ctx)) {
      return;
    }
    el.width = W;
    el.height = H;
    ctx.clearRect(0, 0, W, H);
    drawFrame(ctx, W, H, {
      caption: config.caption,
      frame: config.frame,
      role: config.role,
      station: stationFor(name, config.mode),
    });
  }, [config, name, preview]);

  /**
   * The media kit: every saved config, each in a few seeded variations,
   * rendered offline at each chosen size with the interface over it,
   * downloaded as one zip. Variation 1 is the saved config exactly.
   */
  const exportKit = useCallback(async () => {
    if (!field) {
      return;
    }
    const sources = kitSources(saved);
    setRecording(true);
    const files: { data: Uint8Array; name: string }[] = [];
    const formats: Format[] = format === "both" ? ["og", "4:3"] : [format];
    try {
      const total = sources.length * variations * formats.length;
      for (const f of formats) {
        setFormatSize(field, f);
        for (const source of sources) {
          for (let v = 0; v < variations; v += 1) {
            setStatus(`Rendering ${files.length + 1} of ${total}…`);
            const cfg: OgConfig = {
              ...DEFAULTS,
              ...source.config,
              frame: config.frame,
              seed: source.config.seed + v * 7919,
              role: v % 2,
            };
            const data = await renderStill(field, cfg, source.name);
            if (data) {
              files.push({
                data,
                // ASCII folder names: zip tools disagree on non-ASCII ones.
                name: `${FORMATS[f].w}x${FORMATS[f].h}/uixmat-${source.name}-${v + 1}.png`,
              });
            }
          }
        }
      }
      download(zip(files), "uixmat-media-kit.zip");
      setStatus(`Exported ${files.length} images · uixmat-media-kit.zip`);
    } finally {
      setRecording(false);
    }
  }, [field, saved, config, variations, format]);

  const save = useCallback(async () => {
    if (!field) {
      return;
    }
    // public/og holds the 1200×630 cards the pages point to.
    if (preview !== "og") {
      setStatus("Switch size to 1200×630 to save an OG image.");
      return;
    }
    await new Promise((r) => requestAnimationFrame(r));
    const png = exportPng(field, config, name);
    const body = JSON.stringify({ name, config, png });
    navigator.clipboard
      ?.writeText(JSON.stringify(config, null, 2))
      .catch(() => undefined);
    const res = await fetch("/lab/og/api", { method: "POST", body });
    const json = (await res.json()) as {
      config: string;
      png: string;
      saved: Saved[];
    };
    setSaved(json.saved);
    setStatus(`Saved ${json.png} and ${json.config}`);
  }, [field, config, name, preview]);

  // og:video: the live engine performing a short transmission, recorded off
  // the canvas, converted to MP4 on the server.
  const record = useCallback(async () => {
    if (!field) {
      return;
    }
    setRecording(true);
    if (config.mode === "loop") {
      try {
        await recordLoop(field, config, setStatus);
      } finally {
        setRecording(false);
      }
      return;
    }
    setStatus("Recording…");
    field.timeOverride = null;
    field.glitchHold = null;
    field.tween("bloom", config.bloom, 0);
    const stream = field.canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, {
      mimeType: "video/webm;codecs=vp9",
      videoBitsPerSecond: 8_000_000,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise<void>((r) => {
      recorder.onstop = () => r();
    });
    const wait = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
    recorder.start();
    const steps: [Promise<Targets> | Targets, number][] = [
      [
        withSeed(config.seed, () =>
          phrase(field, ["I'm Matt."], { maxSize: 0.26 })
        ),
        1.6,
      ],
      [
        withSeed(config.seed, () =>
          phrase(field, ["Design engineer.", "Head of Product at Cal.com."], {
            maxSize: 0.16,
          })
        ),
        1.8,
      ],
      [
        buildTargets(field, { ...config, mode: "portrait" }).then(
          (b) => b.targets
        ),
        2,
      ],
      [
        buildTargets(field, { ...config, mode: "x" }).then((b) => b.targets),
        1.6,
      ],
    ];
    await dissolve(field, 0.8);
    for (const [targets, hold] of steps) {
      await condense(field, await targets, 2.2, 0);
      await wait(hold);
      field.glitch(0.6);
      await dissolve(field, 1.6);
    }
    recorder.stop();
    await done;
    setStatus("Converting to MP4…");
    const res = await fetch("/lab/og/api?video=transmission", {
      method: "POST",
      body: new Blob(chunks, { type: "video/webm" }),
    });
    const json = (await res.json()) as { video: string };
    setStatus(`Saved ${json.video}`);
    setRecording(false);
  }, [field, config]);

  return (
    <main className="min-h-dvh bg-black p-6 font-mono text-[12px] text-[oklch(0.8_0_0)]">
      <div className="flex flex-col gap-6 xl:flex-row">
        <div className="flex flex-col gap-3">
          <div className="relative w-full max-w-[1200px]">
            <canvas
              className="block w-full cursor-pointer rounded-md border border-white/10"
              onClick={() => set("seed", Math.floor(Math.random() * 1_000_000))}
              ref={canvas}
              style={{
                aspectRatio: `${FORMATS[preview].w} / ${FORMATS[preview].h}`,
              }}
            />
            <canvas
              aria-hidden
              className="pointer-events-none absolute inset-0 h-full w-full rounded-md"
              ref={overlay}
            />
          </div>
          <p className="text-[oklch(0.55_0_0)]">
            seed {config.seed} · click the canvas for a new one ·{" "}
            {FORMATS[preview].label}
          </p>
          <p className="text-[oklch(0.55_0_0)]">
            media kit shots · click to preview and tune · saving under a
            shot&apos;s name replaces it
          </p>
          <div className="flex flex-wrap gap-2">
            {kitSources(saved).map((s) => {
              const isSaved = saved.some((x) => x.name === s.name);
              return (
                <button
                  className={`rounded px-2 py-1 hover:bg-white/10 ${name === s.name ? "border border-white/60" : "border border-white/15"}`}
                  key={s.name}
                  onClick={() => {
                    setConfig(s.config);
                    setName(s.name);
                  }}
                  type="button"
                >
                  {s.name}
                  {isSaved ? (
                    <span className="ml-1 text-[oklch(0.65_0.1_150)]">●</span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <p className="text-[oklch(0.65_0.1_150)]">{status}</p>
        </div>

        <div className="flex w-full max-w-[320px] flex-col gap-3">
          <div className="flex flex-wrap gap-1">
            {MODES.map((m) => (
              <button
                className={`rounded px-2 py-1 ${config.mode === m ? "bg-white text-black" : "border border-white/15"}`}
                key={m}
                onClick={() => set("mode", m)}
                type="button"
              >
                {m}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-[oklch(0.55_0_0)]">frame</span>
            {FRAMES.map((f) => (
              <button
                className={`rounded px-2 py-1 ${config.frame === f ? "bg-white text-black" : "border border-white/15"}`}
                key={f}
                onClick={() => set("frame", f)}
                type="button"
              >
                {f}
              </button>
            ))}
          </div>
          <label className="flex flex-col gap-1">
            text
            <input
              className="rounded border border-white/15 bg-transparent px-2 py-1"
              onChange={(e) => set("text", e.target.value)}
              value={config.text}
            />
          </label>
          <label className="flex flex-col gap-1">
            caption
            <input
              className="rounded border border-white/15 bg-transparent px-2 py-1"
              onChange={(e) => set("caption", e.target.value)}
              value={config.caption}
            />
          </label>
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
                setName(e.target.value.replace(/[^a-z0-9-]/giu, ""))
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
              Save PNG + config
            </button>
            <button
              className="flex-1 rounded border border-white/25 px-3 py-2 disabled:opacity-40"
              disabled={recording}
              onClick={record}
              type="button"
            >
              Record og:video
            </button>
          </div>
          <div className="flex flex-col gap-2 border-t border-white/10 pt-3">
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[oklch(0.55_0_0)]">size</span>
              {(["og", "4:3", "both"] as const).map((f) => (
                <button
                  className={`rounded px-2 py-1 ${format === f ? "bg-white text-black" : "border border-white/15"}`}
                  key={f}
                  onClick={() => setFormat(f)}
                  type="button"
                >
                  {f === "both" ? "both" : FORMATS[f].label}
                </button>
              ))}
            </div>
            <label className="flex flex-col gap-1">
              <span className="flex justify-between">
                media kit · variations per saved config
                <span className="text-[oklch(0.55_0_0)]">{variations}</span>
              </span>
              <input
                max={6}
                min={1}
                onChange={(e) => setVariations(Number(e.target.value))}
                step={1}
                type="range"
                value={variations}
              />
            </label>
            <button
              className="rounded bg-[oklch(0.55_0.22_285)] px-3 py-2 text-white disabled:opacity-40"
              disabled={recording || !field}
              onClick={exportKit}
              type="button"
            >
              Export media kit ·{" "}
              {kitSources(saved).length *
                variations *
                (format === "both" ? 2 : 1)}{" "}
              images
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
