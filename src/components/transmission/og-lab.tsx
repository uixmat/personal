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
import { Descent } from "./vihren";

const W = 1200;
const H = 630;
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
  glitch: number;
  grain: number;
  haze: number;
  /** Loop length in seconds for the "loop" og:video. */
  loop: number;
  mode: Mode;
  /** Descent progress for "vihren" and "loop" (0 orbit … 1 ridge). */
  progress: number;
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
}

const DEFAULTS: OgConfig = {
  mode: "line",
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
  ["ridge", -1400, 200, 10],
  ["ridgeY", -300, 300, 5],
  ["sway", 0, 1, 0.05],
  ["loop", 4, 16, 0.5],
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
function withSeed<T>(seed: number, fn: () => T): T {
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

async function buildTargets(field: Field, config: OgConfig): Promise<Built> {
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

function apply(field: Field, config: OgConfig) {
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

/** WebGL frame + burned-in caption, as a PNG data URL. */
function exportPng(field: Field, caption: string) {
  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  const ctx = out.getContext("2d");
  if (!ctx) {
    return "";
  }
  ctx.drawImage(field.canvas, 0, 0, W, H);
  if (caption) {
    ctx.font = "500 18px var(--font-geist-mono), ui-monospace, monospace";
    ctx.fillStyle = "rgba(235, 238, 255, 0.72)";
    ctx.fillText(caption, 48, H - 44);
  }
  return out.toDataURL("image/png");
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

interface Saved {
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
  }, [field, config, recording]);

  const set = <K extends keyof OgConfig>(key: K, value: OgConfig[K]) =>
    setConfig((c) => ({ ...c, [key]: value }));

  const save = useCallback(async () => {
    if (!field) {
      return;
    }
    await new Promise((r) => requestAnimationFrame(r));
    const png = exportPng(field, config.caption);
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
  }, [field, config, name]);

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
          <canvas
            className="w-full max-w-[1200px] cursor-pointer rounded-md border border-white/10"
            onClick={() => set("seed", Math.floor(Math.random() * 1_000_000))}
            ref={canvas}
            style={{ aspectRatio: `${W} / ${H}` }}
          />
          <p className="text-[oklch(0.55_0_0)]">
            seed {config.seed} · click the canvas for a new one · 1200×630
          </p>
          <div className="flex flex-wrap gap-2">
            {saved.map((s) => (
              <button
                className="rounded border border-white/15 px-2 py-1 hover:bg-white/10"
                key={s.name}
                onClick={() => {
                  setConfig({ ...DEFAULTS, ...s.config });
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
        </div>
      </div>
    </main>
  );
}
