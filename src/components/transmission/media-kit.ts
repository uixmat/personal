/**
 * Media kit: the site's interface drawn over a rendered frame, and a tiny
 * zip writer so a batch of stills downloads as one file. Dev-only; used by
 * the OG lab.
 */
import { STATIONS, type Station } from "./content";
import { ROLES, SOCIALS } from "./ui";

/** How much of the site's interface sits over the particles. */
export const FRAMES = ["none", "handle", "hud"] as const;
export type Frame = (typeof FRAMES)[number];

export type StationId = Station["id"];

/** Which station a saved config shows, from its name, else its mode. */
export function stationFor(name: string, mode: string): StationId {
  const byName = STATIONS.find((s) => s.id === name);
  if (byName) {
    return byName.id;
  }
  if (mode === "grid") {
    return "grid";
  }
  if (mode === "snow" || mode === "vihren") {
    return "vihren";
  }
  return "home";
}

const cssFont = (variable: string, fallback: string) => {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(variable)
    .trim();
  return value ? `${value}, ${fallback}` : fallback;
};

const ink = (l: number, a = 1) => `oklch(${l} 0 0 / ${a})`;

/**
 * The site's chrome at OG size, set the way the live site sets it: handle,
 * role and links top left with the receiver line under them, the stations
 * top right, the caption and the tuning keys along the bottom. Sizes are
 * the site's, scaled up a little so they survive a social feed's downscale.
 */
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  {
    caption,
    frame,
    role,
    station,
  }: { caption: string; frame: Frame; role: number; station: StationId }
) {
  if (frame === "none") {
    return;
  }
  const mono = cssFont("--font-geist-mono", "ui-monospace, monospace");
  // Sized like the site, a little larger, and a little larger again on bigger canvases.
  const k = 1.3 * Math.sqrt(w / 1200);
  const pad = 30 * k;
  const size = 11 * k;
  ctx.save();
  ctx.textBaseline = "top";

  if (caption) {
    ctx.font = `500 ${size * 1.1}px ${mono}`;
    ctx.fillStyle = ink(0.8);
    ctx.fillText(caption, pad, h - pad - size);
  }
  if (frame === "handle") {
    ctx.restore();
    return;
  }

  // Top left: who is transmitting.
  let y = pad;
  const line = (text: string, l: number) => {
    ctx.font = `400 ${size}px ${mono}`;
    ctx.fillStyle = ink(l);
    ctx.fillText(text, pad, y);
    y += size * 1.75;
  };
  line("uixmat.dev", 0.92);
  line(ROLES[role % ROLES.length], 0.62);
  const icon = size * 1.05;
  let x = pad;
  ctx.fillStyle = ink(0.62);
  for (const s of SOCIALS) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(icon / 24, icon / 24);
    ctx.fill(new Path2D(s.icon.path));
    ctx.restore();
    x += icon + size * 0.95;
  }
  y += icon + size * 0.75;
  const current = STATIONS.find((s) => s.id === station) ?? STATIONS[0];
  line(
    `rx ${current.freq.toFixed(3)} mhz · ${current.name.toLowerCase()}`,
    0.45
  );

  // Top right: the stations, the current one lit with its diamond filled.
  ctx.font = `400 ${size}px ${mono}`;
  ctx.textAlign = "right";
  let right = w - pad;
  for (const s of [...STATIONS.slice(1)].reverse()) {
    const on = s.id === station;
    ctx.fillStyle = on ? ink(0.96) : ink(0.6);
    ctx.fillText(on ? "◆" : "◇", right, pad);
    right -= ctx.measureText("◇").width + size * 0.4;
    ctx.fillText(s.name, right, pad);
    right -= ctx.measureText(s.name).width + size * 1.6;
  }

  // Bottom right: the tuning keys.
  const key = size * 2;
  const keyY = h - pad - key + size * 0.3;
  const drawKey = (kx: number, glyph: string) => {
    ctx.strokeStyle = ink(1, 0.16);
    ctx.fillStyle = ink(1, 0.05);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(kx - key, keyY, key, key, size * 0.45);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = ink(0.85);
    ctx.fillText(glyph, kx - key / 2, keyY + key / 2);
  };
  drawKey(w - pad, "→");
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillStyle = ink(0.55);
  const tuneX = w - pad - key - size * 0.9;
  ctx.fillText("tune", tuneX, keyY + key / 2);
  drawKey(tuneX - ctx.measureText("tune").width - size * 0.9, "←");
  ctx.restore();
}

/* Zip ----------------------------------------------------------------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array) {
  let c = 0xff_ff_ff_ff;
  for (const byte of data) {
    c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xff_ff_ff_ff) >>> 0;
}

/**
 * A stored (uncompressed) zip. PNGs are already compressed, so deflating
 * them again would cost time for nothing.
 */
export function zip(files: { data: Uint8Array; name: string }[]): Blob {
  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const file of files) {
    const name = new TextEncoder().encode(file.name);
    const crc = crc32(file.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04_03_4b_50, true);
    local.setUint16(4, 20, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, file.data.length, true);
    local.setUint32(22, file.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(local.buffer, name, file.data as Uint8Array<ArrayBuffer>);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02_01_4b_50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, file.data.length, true);
    entry.setUint32(24, file.data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    const record = new Uint8Array(46 + name.length);
    record.set(new Uint8Array(entry.buffer), 0);
    record.set(name, 46);
    central.push(record);
    offset += 30 + name.length + file.data.length;
  }
  const size = central.reduce((s, r) => s + r.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06_05_4b_50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], {
    type: "application/zip",
  });
}

/** Hand a blob to the browser as a download. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
