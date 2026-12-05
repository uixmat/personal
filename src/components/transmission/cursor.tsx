"use client";

import { useEffect, useRef } from "react";

const CLICKABLE =
  'a, button, [role="button"], label, select, input[type="range"]';
const COUNT = 22;

/** Resting colour: the field's cold snow. Hover: a deep blue-violet. */
const REST = [232, 238, 255];
const HOT = [112, 86, 255];

/**
 * The cursor as a small swarm of light. A sharp core sits exactly on the
 * pointer so aiming never lags; a few motes trail behind it like a comet and
 * drift on their own. Over anything clickable the swarm gathers into a ring
 * and glows deep blue-violet; pressing pulls it in tight.
 */
export function ParticleCursor() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!(canvas && ctx)) {
      return;
    }
    let dpr = 1;
    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio);
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
    };
    resize();
    window.addEventListener("resize", resize);

    // One soft sprite, tinted per frame.
    const sprite = document.createElement("canvas");
    sprite.width = 64;
    sprite.height = 64;
    const sctx = sprite.getContext("2d");
    if (sctx) {
      const g = sctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.25, "rgba(255,255,255,0.55)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      sctx.fillStyle = g;
      sctx.fillRect(0, 0, 64, 64);
    }
    const tinted = document.createElement("canvas");
    tinted.width = 64;
    tinted.height = 64;
    const tctx = tinted.getContext("2d");

    const motes = Array.from({ length: COUNT }, (_, i) => ({
      x: -100,
      y: -100,
      // Followers further down the tail are lazier.
      ease: 26 - (i / COUNT) * 20,
      phase: Math.random() * Math.PI * 2,
      speed: 0.6 + Math.random() * 1.4,
      size: 1.2 + Math.random() * 1.8,
    }));
    const pointer = { x: -100, y: -100 };
    let visible = 0;
    let shown = false;
    let hover = 0;
    let hot = false;
    let press = 0;
    let pressed = false;
    let raf = 0;
    let last = performance.now();

    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") {
        return;
      }
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      if (!shown) {
        for (const m of motes) {
          m.x = pointer.x;
          m.y = pointer.y;
        }
      }
      shown = true;
      hot = Boolean((e.target as Element | null)?.closest?.(CLICKABLE));
    };
    const down = () => {
      pressed = true;
    };
    const up = () => {
      pressed = false;
    };
    const leave = () => {
      shown = false;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    document.documentElement.addEventListener("pointerleave", leave);

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      visible += ((shown ? 1 : 0) - visible) * (1 - Math.exp(-dt * 10));
      hover += ((hot ? 1 : 0) - hover) * (1 - Math.exp(-dt * 9));
      press += ((pressed ? 1 : 0) - press) * (1 - Math.exp(-dt * 18));

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (visible < 0.01 || !tctx) {
        return;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = "lighter";

      const color = REST.map((c, k) => Math.round(c + (HOT[k] - c) * hover));
      tctx.globalCompositeOperation = "source-over";
      tctx.clearRect(0, 0, 64, 64);
      tctx.drawImage(sprite, 0, 0);
      tctx.globalCompositeOperation = "source-in";
      tctx.fillStyle = `rgb(${color[0]},${color[1]},${color[2]})`;
      tctx.fillRect(0, 0, 64, 64);

      const draw = (x: number, y: number, r: number, a: number) => {
        ctx.globalAlpha = Math.min(1, a) * visible;
        ctx.drawImage(tinted, x - r, y - r, r * 2, r * 2);
      };

      // Hovering, the motes gather into a slowly turning ring; pressing
      // tightens it.
      const ring = (13 + hover * 3) * (1 - press * 0.45);
      motes.forEach((m, i) => {
        const angle = (i / COUNT) * Math.PI * 2 + t * 1.1;
        const orbit = hover * ring;
        const wobble = (1 - hover) * 3;
        const tx =
          pointer.x +
          Math.cos(angle) * orbit +
          Math.sin(t * m.speed + m.phase) * wobble;
        const ty =
          pointer.y +
          Math.sin(angle) * orbit +
          Math.cos(t * m.speed * 1.3 + m.phase) * wobble;
        const k = 1 - Math.exp(-dt * (m.ease + hover * 14));
        m.x += (tx - m.x) * k;
        m.y += (ty - m.y) * k;
        const tail = 1 - i / COUNT;
        draw(
          m.x,
          m.y,
          m.size * (2.2 + hover * 1.2),
          0.22 + tail * 0.35 + hover * 0.25
        );
      });

      // Halo, then the sharp core exactly on the pointer.
      draw(pointer.x, pointer.y, 16 + hover * 18, 0.12 + hover * 0.3);
      draw(pointer.x, pointer.y, 4.5 - press * 1.5, 0.95);
      ctx.globalAlpha = 1;
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
      document.documentElement.removeEventListener("pointerleave", leave);
    };
  }, []);

  return (
    <canvas
      aria-hidden
      className="pointer-events-none fixed inset-0 z-[100] h-full w-full"
      ref={ref}
    />
  );
}
