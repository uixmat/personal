import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const ROOT = process.cwd();
const CONFIGS = path.join(ROOT, "src/components/transmission/og-configs.json");
const SHOWCASE = path.join(
  ROOT,
  "src/components/transmission/showcase-configs.json"
);
const OUT = path.join(ROOT, "public/og");
const FRAMES = path.join(ROOT, ".next/og-frames");

const H264 = [
  "-an",
  "-c:v",
  "libx264",
  "-preset",
  "slow",
  "-pix_fmt",
  "yuv420p",
  "-crf",
  "23",
  "-movflags",
  "+faststart",
];

/**
 * A seamless loop: play [fade, loop], then crossfade the recording's tail
 * [loop, loop + fade] into its head [0, fade], which leads straight back into
 * the frame the video starts on. Without a loop, just scale.
 */
function loopFilter(loop: number, fade: number, w = 1200, h = 630) {
  const size = `scale=${w}:${h}`;
  if (!(loop > 0 && fade > 0)) {
    return ["-vf", size];
  }
  return [
    "-filter_complex",
    [
      `[0:v]fps=30,${size},setpts=PTS-STARTPTS,split=3[a][b][c]`,
      `[a]trim=0:${fade},setpts=PTS-STARTPTS[head]`,
      `[b]trim=${fade}:${loop},setpts=PTS-STARTPTS[body]`,
      `[c]trim=${loop}:${loop + fade},setpts=PTS-STARTPTS[tail]`,
      `[tail][head]xfade=transition=fade:duration=${fade}:offset=0[seam]`,
      "[body][seam]concat=n=2:v=1:a=0[out]",
    ].join(";"),
    "-map",
    "[out]",
  ];
}

interface Saved {
  config: unknown;
  name: string;
}

const dev = () => process.env.NODE_ENV !== "production";

async function readSaved(file = CONFIGS): Promise<Saved[]> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as Saved[];
  } catch {
    return [];
  }
}

export async function GET(request: Request) {
  if (!dev()) {
    return new Response(null, { status: 404 });
  }
  const showcase = new URL(request.url).searchParams.has("showcase");
  return Response.json(await readSaved(showcase ? SHOWCASE : CONFIGS));
}

/**
 * Dev-only: saves an OG still (PNG + its config) or, with `?video=name`, a
 * recorded WebM converted to MP4 with ffmpeg.
 */
export async function POST(request: Request) {
  if (!dev()) {
    return new Response(null, { status: 404 });
  }
  await mkdir(OUT, { recursive: true });
  const query = new URL(request.url).searchParams;

  // Showcase configs: the whole config, pretty-printed, keyed by name.
  if (query.has("showcase")) {
    const { name, config } = (await request.json()) as Saved;
    const safe = name.replace(/[^a-z0-9-]/gi, "") || "untitled";
    const saved = (await readSaved(SHOWCASE)).filter((s) => s.name !== safe);
    saved.push({ name: safe, config });
    await writeFile(SHOWCASE, `${JSON.stringify(saved, null, 2)}\n`);
    return Response.json({
      saved,
      path: "src/components/transmission/showcase-configs.json",
    });
  }

  // Offline loop renders: numbered JPEG frames, then one stitch + encode.
  const frame = query.get("frames");
  if (frame === "start") {
    await rm(FRAMES, { recursive: true, force: true });
    await mkdir(FRAMES, { recursive: true });
    return Response.json({ ok: true });
  }
  if (frame !== null) {
    const index = Number.parseInt(frame, 10);
    await writeFile(
      path.join(FRAMES, `${String(index).padStart(5, "0")}.jpg`),
      Buffer.from(await request.arrayBuffer())
    );
    return Response.json({ ok: true });
  }
  const encode = query.get("encode");
  if (encode) {
    const safe = encode.replace(/[^a-z0-9-]/giu, "");
    const fps = Number(query.get("fps")) || 30;
    const loop = Number(query.get("loop"));
    const fade = Number(query.get("fade"));
    const mp4 = path.join(OUT, `${safe}.mp4`);
    await run("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-framerate",
      String(fps),
      "-i",
      path.join(FRAMES, "%05d.jpg"),
      ...loopFilter(
        loop,
        fade,
        Number(query.get("w")) || 1200,
        Number(query.get("h")) || 630
      ),
      ...H264,
      mp4,
    ]);
    await rm(FRAMES, { recursive: true, force: true });
    return Response.json({ video: `/og/${safe}.mp4` });
  }

  const video = query.get("video");
  if (video) {
    const safe = video.replace(/[^a-z0-9-]/giu, "");
    const webm = path.join(OUT, `${safe}.webm`);
    const mp4 = path.join(OUT, `${safe}.mp4`);
    await writeFile(webm, Buffer.from(await request.arrayBuffer()));
    await run("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-i",
      webm,
      ...loopFilter(Number(query.get("loop")), Number(query.get("fade"))),
      ...H264,
      mp4,
    ]);
    await rm(webm, { force: true });
    return Response.json({ video: `/og/${safe}.mp4` });
  }

  const { name, config, png } = (await request.json()) as {
    config: unknown;
    name: string;
    png: string;
  };
  const safe = name.replace(/[^a-z0-9-]/giu, "") || "untitled";
  await writeFile(
    path.join(OUT, `${safe}.png`),
    Buffer.from(png.replace(/^data:image\/png;base64,/u, ""), "base64")
  );
  const saved = (await readSaved()).filter((s) => s.name !== safe);
  saved.push({ name: safe, config });
  await writeFile(CONFIGS, `${JSON.stringify(saved, null, 2)}\n`);
  return Response.json({
    saved,
    png: `public/og/${safe}.png`,
    config: "src/components/transmission/og-configs.json",
  });
}
