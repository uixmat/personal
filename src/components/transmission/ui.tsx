"use client";

import { siGithub, siInstagram, siStrava, siX } from "simple-icons";
import { useEffect, useRef, useState } from "react";
import { site } from "@/lib/site";
import type { Receiver } from "./audio";
import { RESTING } from "./content";
import { SignalText } from "./signal-text";

const NOISE_CHARS = "▚▞░▒/\\|-_=+<>01";

/** Text that arrives scrambled and resolves left to right. */
export function Decode({
  text,
  delay = 0,
  className,
}: {
  className?: string;
  delay?: number;
  text: string;
}) {
  const [shown, setShown] = useState("");
  useEffect(() => {
    let frame = 0;
    let raf = 0;
    const start = performance.now() + delay;
    const tick = (now: number) => {
      const t = now - start;
      if (t < 0) {
        raf = requestAnimationFrame(tick);
        return;
      }
      frame += 1;
      const settled = Math.floor(t / 28);
      const out = [...text]
        .map((c, i) => {
          if (i < settled || c === " ") {
            return c;
          }
          if (i > settled + 6) {
            return "";
          }
          return NOISE_CHARS[(i * 7 + frame) % NOISE_CHARS.length];
        })
        .join("");
      setShown(out);
      if (settled < text.length) {
        raf = requestAnimationFrame(tick);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text, delay]);
  return (
    <span className={className}>
      <span className="sr-only">{text}</span>
      <span aria-hidden>{shown}</span>
    </span>
  );
}

/** A hairline oscilloscope of whatever is playing; flat and quiet in silence. */
export function Waveform({
  receiver,
  width = 88,
  height = 22,
}: {
  height?: number;
  receiver: Receiver;
  width?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!(canvas && ctx)) {
      return;
    }
    const dpr = Math.min(2, window.devicePixelRatio);
    const W = width;
    const H = height;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.scale(dpr, dpr);
    let raf = 0;
    let t = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      t += 1;
      const data = receiver.waveform();
      ctx.clearRect(0, 0, W, H);
      ctx.beginPath();
      for (let x = 0; x <= W; x += 1) {
        const v = data
          ? (data[Math.floor((x / W) * (data.length - 1))] - 128) / 128
          : Math.sin(x * 0.4 + t * 0.05) * 0.02 * Math.sin(t * 0.013);
        const edge = Math.sin((x / W) * Math.PI);
        const y = H / 2 + v * H * 1.6 * edge;
        if (x === 0) {
          ctx.moveTo(x, y);
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.strokeStyle = "rgba(240,242,255,0.7)";
      ctx.lineWidth = 1;
      ctx.stroke();
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [receiver, width, height]);
  return (
    <canvas aria-hidden className="block" ref={ref} style={{ width, height }} />
  );
}

/** The resting page: two short paragraphs, every word its own reveal. */
export function Resting({
  revealed,
  receiver,
  ref,
}: {
  receiver: Receiver;
  ref: React.Ref<HTMLDivElement>;
  revealed: boolean;
}) {
  let index = 0;
  const words = (text: string) =>
    text.split(/(\s+)/u).map((part, i) => {
      if (!part.trim()) {
        return part;
      }
      index += 1;
      return (
        <span
          className="tx-word"
          // biome-ignore lint/suspicious/noArrayIndexKey: static copy, split once
          key={i}
          style={{ "--i": index } as React.CSSProperties}
        >
          {part}
        </span>
      );
    });

  return (
    <div
      className="pointer-events-none fixed inset-0 flex items-center justify-center px-6 data-[revealed=true]:pointer-events-auto"
      data-revealed={revealed}
    >
      <div className="w-full max-w-[34rem]">
        <div
          className="space-y-5 text-[1.1875rem] leading-[1.55] tracking-[0.005em] [word-spacing:0.06em] text-[oklch(0.68_0_0)] sm:text-[1.375rem]"
          ref={ref}
        >
          {RESTING.map((para, p) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static copy
            <p key={p}>
              {para.map((seg, s) =>
                seg.href ? (
                  <a
                    className="tx-link"
                    href={seg.href}
                    // biome-ignore lint/suspicious/noArrayIndexKey: static copy
                    key={s}
                    rel="noopener"
                    target="_blank"
                  >
                    {words(seg.text)}
                  </a>
                ) : (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static copy
                  <span key={s}>{words(seg.text)}</span>
                )
              )}
            </p>
          ))}
        </div>
        <div
          className="tx-fade mt-9 border-t border-[oklch(1_0_0/0.12)] pt-5"
          style={{ "--d": "900ms" } as React.CSSProperties}
        >
          <div className="flex items-center justify-between">
            <Waveform receiver={receiver} />
            <span className="font-mono text-[11px] text-[oklch(0.55_0_0)]">
              uixmat
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** A keycap: glassy, blurred backing, hairline border, presses on click. */
export function Kbd({
  children,
  label,
  onClick,
}: {
  children: React.ReactNode;
  label?: string;
  onClick?: () => void;
}) {
  const className = "tx-kbd";
  if (onClick) {
    return (
      <button
        aria-label={label}
        className={className}
        onClick={onClick}
        type="button"
      >
        {children}
      </button>
    );
  }
  return (
    <kbd aria-label={label} className={className}>
      {children}
    </kbd>
  );
}

interface Spark {
  life: number;
  vx: number;
  vy: number;
  x: number;
  y: number;
}

/**
 * A small ball of particle energy that lives on the active nav item's
 * diamond and, when the station changes, flies to the next one along an
 * arcing spline, shedding sparks. On the hydrogen line it rests, dimmed.
 */
export function NavOrb({
  anchors,
  active,
}: {
  active: number;
  anchors: React.RefObject<(HTMLElement | null)[]>;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    const host = canvas?.parentElement;
    if (!(canvas && ctx && host)) {
      return;
    }
    const PAD = 28;
    const dpr = Math.min(2, window.devicePixelRatio);
    const sparks: Spark[] = [];
    let raf = 0;
    let last = performance.now();
    let pos: { x: number; y: number } | null = null;
    let flight: {
      from: { x: number; y: number };
      start: number;
      to: number;
    } | null = null;
    let current = activeRef.current;
    let glow = current < 0 ? 0.25 : 1;

    const anchorPoint = (index: number) => {
      const el = anchors.current?.[Math.max(0, index)];
      if (!el) {
        return null;
      }
      const a = el.getBoundingClientRect();
      const h = host.getBoundingClientRect();
      return {
        x: a.left + a.width / 2 - h.left + PAD,
        y: a.top + a.height / 2 - h.top + PAD,
      };
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const w = host.clientWidth + PAD * 2;
      const hgt = host.clientHeight + PAD * 2;
      if (canvas.width !== Math.round(w * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(hgt * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${hgt}px`;
      }

      if (activeRef.current !== current) {
        current = activeRef.current;
        if (pos) {
          flight = { from: { ...pos }, to: current, start: now };
        }
      }
      const target = anchorPoint(current);
      if (!target) {
        return;
      }
      pos ??= { ...target };

      let speed = 0;
      if (flight) {
        const t = Math.min(1, (now - flight.start) / 700);
        const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
        const end = anchorPoint(flight.to) ?? target;
        // Cubic Bézier that dips below the row, like a thrown arc.
        const lift = 16 + Math.abs(end.x - flight.from.x) * 0.08;
        const c1 = {
          x: flight.from.x + (end.x - flight.from.x) * 0.25,
          y: flight.from.y + lift,
        };
        const c2 = {
          x: flight.from.x + (end.x - flight.from.x) * 0.75,
          y: end.y + lift,
        };
        const u = 1 - e;
        const nx =
          u ** 3 * flight.from.x +
          3 * u * u * e * c1.x +
          3 * u * e * e * c2.x +
          e ** 3 * end.x;
        const ny =
          u ** 3 * flight.from.y +
          3 * u * u * e * c1.y +
          3 * u * e * e * c2.y +
          e ** 3 * end.y;
        speed = Math.hypot(nx - pos.x, ny - pos.y) / Math.max(dt, 0.001);
        pos = { x: nx, y: ny };
        if (t >= 1) {
          flight = null;
        }
      } else {
        pos.x += (target.x - pos.x) * (1 - Math.exp(-dt * 12));
        pos.y += (target.y - pos.y) * (1 - Math.exp(-dt * 12));
      }
      glow += ((current < 0 ? 0.25 : 1) - glow) * (1 - Math.exp(-dt * 4));

      const emit = flight ? 6 : Math.random() < 0.35 ? 1 : 0;
      for (let k = 0; k < emit; k += 1) {
        const a = Math.random() * Math.PI * 2;
        const v = (flight ? 18 : 8) * Math.random();
        sparks.push({
          x: pos.x,
          y: pos.y,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v - 4,
          life: 1,
        });
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, hgt);
      ctx.globalCompositeOperation = "lighter";
      for (let k = sparks.length - 1; k >= 0; k -= 1) {
        const s = sparks[k];
        s.life -= dt * (flight ? 1.6 : 1.1);
        if (s.life <= 0) {
          sparks.splice(k, 1);
          continue;
        }
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        ctx.fillStyle = `rgba(205, 212, 255, ${s.life * 0.7 * glow})`;
        ctx.fillRect(s.x - 0.6, s.y - 0.6, 1.2, 1.2);
      }
      const pulse =
        1 + Math.sin(now / 420) * 0.12 + Math.min(1, speed / 900) * 0.6;
      const r = 7 * pulse;
      const g = ctx.createRadialGradient(pos.x, pos.y, 0, pos.x, pos.y, r);
      g.addColorStop(0, `rgba(255, 255, 255, ${0.95 * glow})`);
      g.addColorStop(0.25, `rgba(210, 216, 255, ${0.55 * glow})`);
      g.addColorStop(1, "rgba(150, 160, 255, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
      ctx.fill();
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [anchors]);

  return (
    <canvas
      aria-hidden
      className="pointer-events-none absolute"
      ref={ref}
      style={{ left: -28, top: -28 }}
    />
  );
}

/**
 * A small live render of the particle portrait in the corner of home: it
 * turns slowly; clicking it flies the camera to the portrait slide.
 */
/** How long a hover glitch runs, matched to its sound. */
const THUMB_GLITCH_MS = 1100;

export function PortraitThumb({
  hidden,
  onHover,
  onSelect,
}: {
  hidden: boolean;
  /** Fired when a hover starts a glitch (not on every pointer move). */
  onHover: () => void;
  onSelect: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const glitchAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!(canvas && ctx)) {
      return;
    }
    const S = 88;
    const dpr = Math.min(2, window.devicePixelRatio);
    canvas.width = S * dpr;
    canvas.height = S * dpr;
    let raf = 0;
    let cloud: Float32Array | null = null;
    let cancelled = false;
    import("./portrait").then(({ loadPortrait, turn }) =>
      loadPortrait().then((c) => {
        if (cancelled) {
          return;
        }
        cloud = c;
        const draw = (now: number) => {
          raf = requestAnimationFrame(draw);
          if (!cloud) {
            return;
          }
          const yaw = Math.sin(now / 2600) * 0.45;
          // Hover glitch: bursts that thin out as it decays.
          const age = (now - glitchAt.current) / THUMB_GLITCH_MS;
          const burst = age < 1 && Math.random() < 0.85 - age * 0.6;
          const g = burst ? (1 - age) ** 1.5 : 0;
          // Torn into horizontal bands, each shoved sideways this frame.
          const shift = new Float32Array(16);
          for (let k = 0; k < 16; k += 1) {
            shift[k] =
              Math.random() < g * 0.7 ? (Math.random() - 0.5) * 26 * g : 0;
          }
          const split = g * 3.5;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, S, S);
          ctx.globalCompositeOperation = "lighter";
          for (let i = 0; i < cloud.length; i += 6 * 3) {
            const [x, y] = turn(
              cloud[i],
              cloud[i + 1],
              cloud[i + 2] * 0.55,
              yaw,
              0
            );
            const r = Math.round(Math.min(1, cloud[i + 3] * 1.5) * 255);
            const gr = Math.round(Math.min(1, cloud[i + 4] * 1.5) * 255);
            const b = Math.round(Math.min(1, cloud[i + 5] * 1.5) * 255);
            const py = S * 0.5 - y * S * 0.95;
            const px =
              S / 2 +
              x * S * 0.95 +
              shift[Math.min(15, Math.max(0, Math.floor(py / (S / 16))))];
            if (split > 0.2) {
              // RGB split: each channel lands in a slightly different place.
              ctx.fillStyle = `rgba(${r},0,0,0.6)`;
              ctx.fillRect(px - split, py, 0.9, 0.9);
              ctx.fillStyle = `rgba(0,${gr},0,0.6)`;
              ctx.fillRect(px, py, 0.9, 0.9);
              ctx.fillStyle = `rgba(0,0,${b},0.6)`;
              ctx.fillRect(px + split, py, 0.9, 0.9);
            } else {
              ctx.fillStyle = `rgba(${r},${gr},${b},0.55)`;
              ctx.fillRect(px, py, 0.9, 0.9);
            }
          }
        };
        raf = requestAnimationFrame(draw);
      })
    );
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <button
      aria-label="Fly to Matt's portrait"
      className="tx-kbd tx-fade fixed right-5 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] overflow-hidden sm:right-8 sm:bottom-20"
      data-on={!hidden}
      data-own-glitch
      onClick={onSelect}
      onPointerEnter={(e) => {
        const now = performance.now();
        if (
          e.pointerType === "mouse" &&
          now - glitchAt.current > THUMB_GLITCH_MS + 300
        ) {
          glitchAt.current = now;
          onHover();
        }
      }}
      style={{
        width: 96,
        height: 96,
        padding: 4,
        borderRadius: 14,
        pointerEvents: hidden ? "none" : undefined,
      }}
      type="button"
    >
      <canvas aria-hidden ref={ref} style={{ width: 88, height: 88 }} />
    </button>
  );
}

export const ROLES = ["Design Engineer", "Head of Product"];

/** LinkedIn's "in" mark (simple-icons no longer ships it), 24×24. */
const LINKEDIN = {
  path: "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452z",
};

export const SOCIALS = [
  { label: "X", href: site.x, icon: siX },
  { label: "LinkedIn", href: site.linkedin, icon: LINKEDIN },
  { label: "GitHub", href: site.github, icon: siGithub },
  { label: "Strava", href: site.strava, icon: siStrava },
  { label: "Instagram", href: site.instagram, icon: siInstagram },
];

/**
 * Top left: who is transmitting. The handle, a role that glitches between
 * its two readings, and where else the signal goes out.
 */
export function Identity({ onHome }: { onHome: () => void }) {
  const [role, setRole] = useState(0);
  useEffect(() => {
    const id = window.setInterval(
      () => setRole((r) => (r + 1) % ROLES.length),
      4800
    );
    return () => clearInterval(id);
  }, []);
  return (
    <>
      <a
        className="tx-key text-[oklch(0.92_0_0)]"
        href="/"
        onClick={(e) => {
          e.preventDefault();
          onHome();
        }}
      >
        uixmat.dev
      </a>
      <p className="text-[oklch(0.62_0_0)]">
        <SignalText text={ROLES[role]} />
      </p>
      <ul className="flex items-center gap-3 py-0.5">
        {SOCIALS.map((s) => (
          <li key={s.label}>
            <a
              aria-label={s.label}
              className="tx-key block"
              href={s.href}
              rel="noopener"
              target="_blank"
            >
              <svg
                aria-hidden
                fill="currentColor"
                height={12}
                viewBox="0 0 24 24"
                width={12}
              >
                <path d={s.icon.path} />
              </svg>
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}
