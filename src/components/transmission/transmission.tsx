"use client";

import NumberFlow from "@number-flow/react";
import { IconArrowLeft, IconArrowRight, IconHeadphones } from "central-icons";
import { useReducedMotion } from "motion/react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Receiver } from "./audio";
import { BEATS, COORDS, INTRO, STATIONS } from "./content";
import { ParticleCursor } from "./cursor";
import type { Field } from "./engine";
import { touchClaimed } from "./gestures";
import {
  BEAT_SPACING,
  condense,
  dissolve,
  journey,
  type PortraitSlot,
  phrase,
} from "./phrase";
import { loadPortrait, turn } from "./portrait";
import { pathFor, stationFromPath } from "./routes";
import { sampleElement, toTargets } from "./sample";
import { DescribeScene, GridScene, VihrenScene } from "./scenes";
import { useSequence } from "./sequence";
import { SignalText } from "./signal-text";
import { Identity, Kbd, NavOrb, PortraitThumb, Resting, Waveform } from "./ui";

const BEAT_LIST = BEATS.map((b, i) => ({
  ...b,
  depth: (i + 1) * BEAT_SPACING,
}));

import "./transmission.css";

type Stage = "boot" | "gate" | "intro" | "live";

/** Music clarity and level per station: the further out, the more muffled. */
const MIX: Record<string, { clarity: number; level: number }> = {
  home: { clarity: 1, level: 1 },
  grid: { clarity: 0.55, level: 0.7 },
  describe: { clarity: 0.45, level: 0.6 },
  vihren: { clarity: 0.3, level: 0.85 },
};

/**
 * While the camera is near the portrait it turns slowly in 3D and leans
 * toward the pointer, so it reads as a head, not a picture.
 */
function turnPortrait(field: Field, slot: PortraitSlot) {
  let t = 0;
  let yaw = 0;
  let pitch = 0;
  field.setFrameHook((dt) => {
    if (Math.abs(field.dolly - slot.depth) > 1300) {
      return;
    }
    t += dt;
    const p = field.pointerPosition;
    const px = p.x > 50_000 ? 0 : p.x / field.w;
    const py = p.y > 50_000 ? 0 : p.y / field.h;
    yaw +=
      (Math.sin(t * 0.35) * 0.18 + px * 0.4 - yaw) * (1 - Math.exp(-dt * 3));
    pitch +=
      (Math.cos(t * 0.27) * 0.05 - py * 0.4 - pitch) * (1 - Math.exp(-dt * 3));
    for (let k = 0; k < slot.count; k += 1) {
      const [x, y, z] = turn(
        slot.base[k * 3],
        slot.base[k * 3 + 1],
        slot.base[k * 3 + 2],
        yaw,
        pitch
      );
      field.place(
        slot.start + k,
        x + slot.offsetX,
        y + slot.offsetY,
        z - slot.depth
      );
    }
    field.flag(slot.start + slot.count, false, slot.start);
  });
}

export function Transmission() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const resting = useRef<HTMLDivElement>(null);
  const [receiver] = useState(() => new Receiver());
  const [field, setField] = useState<Field | null>(null);
  const [stage, setStage] = useState<Stage>("boot");
  const pathname = usePathname();
  const indexOfPath = (path: string) =>
    Math.max(
      0,
      STATIONS.findIndex((st) => st.id === stationFromPath(path))
    );
  const [station, setStation] = useState(() => indexOfPath(pathname));
  const [muted, setMuted] = useState(true);
  const [revealed, setRevealed] = useState(false);
  const [caption, setCaption] = useState(false);
  const [layoutKey, setLayoutKey] = useState(0);
  const [touch, setTouch] = useState(false);
  const [beat, setBeat] = useState(-1);
  const [tuneHint, setTuneHint] = useState(false);
  const lens = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion() ?? false;
  const fromIntro = useRef(false);
  const current = STATIONS[station];

  // Boot: build the field, then decide between the gate and a returning visit.
  useEffect(() => {
    let field: Field | null = null;
    let cancelled = false;
    setTouch(matchMedia("(pointer: coarse)").matches);
    import("./engine").then(({ Field }) => {
      if (cancelled || !canvas.current) {
        return;
      }
      field = new Field(canvas.current, { level: receiver.level });
      if (process.env.NODE_ENV === "development") {
        (window as unknown as { __field: Field }).__field = field;
      }
      setField(field);
      // Every visit starts at the gate (sound needs a gesture), and landing
      // on the homepage always plays the intro after it.
      setStage("gate");
    });
    return () => {
      cancelled = true;
      field?.dispose();
    };
  }, [receiver]);

  // Resize: re-lay every scene when the viewport meaningfully changes.
  useEffect(() => {
    if (!field) {
      return;
    }
    let id = 0;
    let { w, h } = field;
    const onResize = () => {
      clearTimeout(id);
      id = window.setTimeout(() => {
        // Always match the canvas to the viewport, or DOM overlays drift off
        // their particles; only re-lay scenes for a meaningful change (not a
        // phone's URL bar sliding away).
        field.resize();
        if (window.innerWidth === w && Math.abs(window.innerHeight - h) < 140) {
          return;
        }
        w = field.w;
        h = field.h;
        setLayoutKey((k) => k + 1);
      }, 250);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [field]);

  // Pointer → field.
  useEffect(() => {
    if (!field) {
      return;
    }
    const move = (e: PointerEvent) => field.pointer(e.clientX, e.clientY);
    const leave = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && STATIONS[station].id !== "vihren") {
        field.pointer(null);
      }
    };
    const out = () => field.pointer(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerdown", move);
    window.addEventListener("pointerup", leave);
    document.documentElement.addEventListener("pointerleave", out);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", move);
      window.removeEventListener("pointerup", leave);
      document.documentElement.removeEventListener("pointerleave", out);
    };
  }, [field, station]);

  // Magnetic repulsion: buttons and links lean a few px away from the cursor,
  // as if it carried a faint charge. Off on touch and with reduced motion.
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (touch || reduced) {
      return;
    }
    const RADIUS = 80;
    const PUSH = 5;
    let pushed = new Set<HTMLElement>();
    let raf = 0;
    let x = 0;
    let y = 0;
    const apply = () => {
      raf = 0;
      const next = new Set<HTMLElement>();
      for (const el of root.current?.querySelectorAll<HTMLElement>(
        "a, button"
      ) ?? []) {
        if (el.className.includes("translate")) {
          continue;
        }
        const r = el.getBoundingClientRect();
        if (r.width === 0) {
          continue;
        }
        // Distance from the cursor to the element's edge (0 inside).
        const dx = Math.max(r.left - x, 0, x - r.right);
        const dy = Math.max(r.top - y, 0, y - r.bottom);
        const edge = Math.hypot(dx, dy);
        if (edge > RADIUS) {
          continue;
        }
        const cx = r.left + r.width / 2 - x;
        const cy = r.top + r.height / 2 - y;
        const len = Math.hypot(cx, cy) || 1;
        // Repels on approach, then relaxes once the cursor arrives, so the
        // target never slides out from under it.
        const f = edge === 0 ? 0 : PUSH * (1 - edge / RADIUS) ** 1.5;
        el.style.translate = `${((cx / len) * f).toFixed(2)}px ${((cy / len) * f).toFixed(2)}px`;
        next.add(el);
      }
      for (const el of pushed) {
        if (!next.has(el)) {
          el.style.translate = "";
        }
      }
      pushed = next;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") {
        return;
      }
      x = e.clientX;
      y = e.clientY;
      raf ||= requestAnimationFrame(apply);
    };
    window.addEventListener("pointermove", move);
    return () => {
      window.removeEventListener("pointermove", move);
      cancelAnimationFrame(raf);
      for (const el of pushed) {
        el.style.translate = "";
      }
    };
  }, [touch, reduced]);

  // Interface sounds: hover and click on anything interactive, panned by x.
  useEffect(() => {
    const target = (e: Event) =>
      (e.target as HTMLElement | null)?.closest?.("a, button");
    const pan = (e: PointerEvent) => (e.clientX / window.innerWidth) * 2 - 1;
    const over = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && target(e)) {
        receiver.play("hover", { pan: pan(e) });
      }
    };
    const down = (e: PointerEvent) => {
      if (target(e)) {
        receiver.play("click", { pan: pan(e) });
      }
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerdown", down);
    return () => {
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerdown", down);
    };
  }, [receiver]);

  // Pause sound with the tab.
  useEffect(() => {
    const onVisibility = () =>
      document.hidden ? receiver.pause() : receiver.resume();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [receiver]);

  /** The retune itself: static, a glitch, and the new station's scene. */
  const switchTo = useCallback(
    (index: number, direction: number) => {
      if (!field) {
        return;
      }
      setTuneHint(false);
      // The whoosh travels the way you're going, never quite the same twice.
      receiver.play("tune", {
        pan: Math.sign(direction) * 0.45,
        pitch: Math.random() * 1.6 - 0.8,
        volume: 0.75,
      });
      receiver.play("static", { volume: 0.7 });
      field.glitch(1);
      setRevealed(false);
      setStation(index);
    },
    [field, receiver]
  );

  // Every station has a URL; tuning pushes history so back/forward retune.
  const tune = useCallback(
    (next: number) => {
      if (!field || stage !== "live") {
        return;
      }
      const index = (next + STATIONS.length) % STATIONS.length;
      if (index === station) {
        // Already home: fly back out of the journey to the start.
        if (index === 0) {
          field.travelTo(0);
        }
        return;
      }
      window.history.pushState(null, "", pathFor(STATIONS[index].id));
      switchTo(index, next - station);
    },
    [field, stage, station, switchTo]
  );

  // Back and forward (or any other URL change) retune to match.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts to the URL only
  useEffect(() => {
    const index = indexOfPath(pathname);
    if (index !== station && stage === "live") {
      switchTo(index, index - station);
    } else if (index !== station) {
      setStation(index);
    }
  }, [pathname]);

  const enter = useCallback(
    (withSound: boolean) => {
      receiver.start(withSound);
      setMuted(!withSound);
      const orientation = DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<string>;
      };
      orientation.requestPermission?.().catch(() => undefined);
      receiver.setClarity(0, 0.1);
      receiver.play("enter");
      // Arriving on a station's own URL goes straight there.
      if (reduced || station !== 0) {
        setStage("live");
        return;
      }
      setStage("intro");
    },
    [receiver, reduced, station]
  );

  const skip = useRef<() => void>(() => undefined);

  const toggleSound = () => {
    if (receiver.started) {
      receiver.setMuted(!muted);
    } else {
      receiver.start(true);
      receiver.setClarity(MIX[current.id].clarity, 0.1);
    }
    setMuted(!muted);
  };

  // Keyboard: ← → tune, esc home (or skip), enter at the gate, r replays.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (stage === "gate" && e.key === "Enter") {
        enter(true);
      } else if (stage === "gate" && e.key === "Escape" && station !== 0) {
        // A deep link's gate: Esc makes it the homepage's, intro and all.
        window.history.replaceState(null, "", pathFor("home"));
        setStation(0);
      } else if (
        stage === "intro" &&
        ["Escape", "Enter", " "].includes(e.key)
      ) {
        skip.current();
      } else if (stage === "live") {
        if (e.key === "ArrowRight") {
          tune(station + 1);
        } else if (e.key === "ArrowLeft") {
          tune(station - 1);
        } else if (e.key === "Escape") {
          tune(0);
        } else if (e.key === "r" && station === 0) {
          setRevealed(false);
          setStage("intro");
        } else if (e.key === "m") {
          toggleSound();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Swipes act like the arrow keys: a quick horizontal flick on touch, or a
  // horizontal two-finger swipe on a trackpad.
  useEffect(() => {
    if (stage !== "live") {
      return;
    }
    let x0 = 0;
    let y0 = 0;
    let t0 = 0;
    const start = (e: TouchEvent) => {
      x0 = e.touches[0].clientX;
      y0 = e.touches[0].clientY;
      t0 = performance.now();
    };
    const end = (e: TouchEvent) => {
      const dx = e.changedTouches[0].clientX - x0;
      const dy = e.changedTouches[0].clientY - y0;
      const fast = performance.now() - t0 < 450;
      if (touchClaimed()) {
        return;
      }
      if (fast && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        tune(station + (dx < 0 ? 1 : -1));
      }
    };
    let sum = 0;
    let lockedUntil = 0;
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) {
        return;
      }
      const now = performance.now();
      if (now < lockedUntil) {
        return;
      }
      sum += e.deltaX;
      if (Math.abs(sum) > 70) {
        tune(station + (sum > 0 ? 1 : -1));
        sum = 0;
        lockedUntil = now + 900;
      }
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchend", end, { passive: true });
    window.addEventListener("wheel", wheel, { passive: true });
    return () => {
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchend", end);
      window.removeEventListener("wheel", wheel);
    };
  }, [stage, station, tune]);

  // Mix follows the station.
  useEffect(() => {
    if (stage !== "live") {
      return;
    }
    const mix = MIX[current.id];
    receiver.setClarity(mix.clarity, 2.5);
    receiver.duck(mix.level);
  }, [stage, current.id, receiver]);

  // Ambient interference: the odd dropout, as if the signal fades.
  useEffect(() => {
    if (!field || stage !== "live" || reduced) {
      return;
    }
    let id = 0;
    const schedule = () => {
      id = window.setTimeout(
        () => {
          field.glitch(0.2 + Math.random() * 0.3);
          receiver.play("static", { volume: 0.35, pan: Math.random() * 2 - 1 });
          schedule();
        },
        9000 + Math.random() * 12_000
      );
    };
    schedule();
    return () => clearTimeout(id);
  }, [field, stage, reduced, receiver]);

  // The gate: the name in particles above the choice of how to enter; the
  // intro's first gust blows it away.
  useSequence(
    field && stage === "gate"
      ? async ({ step }) => {
          field.tween("repel", 0.5, 1);
          await step(document.fonts.ready);
          await step(
            condense(
              field,
              phrase(field, ["uixmat"], {
                maxSize: 0.16,
                centerY: field.h * (field.w < 768 ? 0.2 : 0.16),
              }),
              2.8,
              0.02
            )
          );
        }
      : null,
    [field, stage, layoutKey]
  );

  // The opening transmission.
  useSequence(
    field && stage === "intro"
      ? async ({ step, pause, signal }) => {
          let skipped = false;
          skip.current = () => {
            skipped = true;
            fromIntro.current = false;
            setCaption(false);
            setStage("live");
          };
          signal.addEventListener("abort", () => {
            skip.current = () => undefined;
          });
          setStation(0);
          setRevealed(false);
          field.tween("repel", 0.35, 1);
          await step(dissolve(field, 1.2));
          setCaption(true);
          await pause(1.8);
          for (const [i, line] of INTRO.entries()) {
            const targets = phrase(field, line.blocks, {
              maxSize: i === 0 ? 0.22 : 0.15,
            });
            receiver.setClarity(line.clarity, 2.5);
            if (i === 2) {
              receiver.play("static");
              field.glitch(0.8);
            }
            await step(condense(field, targets, i === 0 ? 3 : 2.4, 0));
            await pause(line.hold);
            receiver.play("dissolve", { volume: 0.7 });
            if (i === INTRO.length - 1) {
              receiver.play("transmit");
            }
            await step(dissolve(field, 2.2));
            if (i === 2) {
              await pause(0.7);
            }
          }
          if (!skipped) {
            fromIntro.current = true;
            setTuneHint(true);
            setCaption(false);
            setStage("live");
          }
        }
      : null,
    [field, stage]
  );

  // Home: particles condense into the paragraph, hand over to real text, then
  // scatter into depth where the journey's beats wait for the camera.
  useSequence(
    field && stage === "live" && current.id === "home"
      ? async ({ step, pause, signal }) => {
          const el = resting.current;
          if (!el) {
            return;
          }
          const intro = fromIntro.current;
          fromIntro.current = false;
          field.tween("repel", 0.6, 1);
          signal.addEventListener("abort", () => {
            field.setDollyRange(0);
            field.setFrameHook(null);
          });
          const travel = BEAT_SPACING * BEATS.length;
          const cloud = await step(loadPortrait());
          const beats = BEAT_LIST.map((b) => ({
            ...b,
            portrait: b.portrait ? cloud : undefined,
          }));
          if (reduced) {
            field.setTargets(journey(field, beats).targets, true);
            field.tween("scatter", 0, 0.1);
            setRevealed(true);
            field.setDollyRange(travel);
            return;
          }
          if ((field.uniforms.uScatter.value as number) < 0.9) {
            await step(dissolve(field, 1));
          }
          await step(document.fonts.ready);
          const sample = sampleElement(el, field.w, field.h, 1);
          await step(
            condense(
              field,
              toTargets(sample, field.n, field.w, field.h, 0.08, 1.15),
              intro ? 2.8 : 2,
              0
            )
          );
          await pause(0.3);
          setRevealed(true);
          await pause(0.1);
          await step(dissolve(field, 1.8));
          field.setDollyRange(travel);
          const route = journey(field, beats);
          await step(condense(field, route.targets, 3.2, 0));
          if (route.portrait) {
            turnPortrait(field, route.portrait);
          }
        }
      : null,
    [field, stage, current.id, layoutKey, reduced]
  );

  // The camera's speed through depth drives the zoom texture: forward
  // databend flying in, reversed flying back out.
  useEffect(() => {
    if (!field || stage !== "live" || current.id !== "home") {
      return;
    }
    let raf = 0;
    let last = performance.now();
    let prev = field.dolly;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.max(0.001, (now - last) / 1000);
      last = now;
      const dolly = field.dolly;
      receiver.scrub((dolly - prev) / dt / 2600);
      prev = dolly;
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      receiver.scrub(0);
    };
  }, [field, stage, current.id, receiver]);

  // Scroll, keys and vertical drags push the camera into depth on home.
  useEffect(() => {
    if (!field || stage !== "live" || current.id !== "home") {
      return;
    }
    const onWheel = (e: WheelEvent) => field.travel(e.deltaY * 1.1);
    const onKey = (e: KeyboardEvent) => {
      const step = {
        ArrowDown: 380,
        ArrowUp: -380,
        " ": 600,
        PageDown: 900,
        PageUp: -900,
      }[e.key];
      if (step) {
        e.preventDefault();
        field.travel(step);
      }
    };
    let y0 = 0;
    const onStart = (e: TouchEvent) => {
      y0 = e.touches[0].clientY;
    };
    const onMove = (e: TouchEvent) => {
      const y = e.touches[0].clientY;
      if (!touchClaimed()) {
        field.travel((y0 - y) * 2.2);
      }
      y0 = y;
    };
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("keydown", onKey);
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
    };
  }, [field, stage, current.id]);

  // The DOM paragraph lives on the focal plane too: as the camera passes it,
  // it grows, blurs and fades like everything else. Beats get captions.
  useEffect(() => {
    if (!field) {
      return;
    }
    let raf = 0;
    let shown = -1;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const dolly = field.dolly;
      const el = lens.current;
      if (el) {
        const k = field.depth / Math.max(field.depth - dolly, 1);
        const blur = Math.min(24, dolly * 0.03);
        const fade = Math.max(0, 1 - dolly / (field.depth * 0.45));
        el.style.transform = dolly > 0.5 ? `scale(${k})` : "";
        el.style.filter = blur > 0.2 ? `blur(${blur}px)` : "";
        el.style.opacity = String(fade);
        el.style.visibility = fade <= 0 ? "hidden" : "";
      }
      const index = BEAT_LIST.findIndex(
        (b) => Math.abs(b.depth - dolly) < BEAT_SPACING * 0.28
      );
      if (index !== shown) {
        shown = index;
        setBeat(index);
        // The caption decodes in; the data sound runs exactly as long.
        if (index >= 0) {
          receiver.play("decode", {
            volume: 0.45,
            seconds: 0.35 + BEAT_LIST[index].caption.length * 0.026,
          });
        }
      }
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, [field, receiver]);

  const sceneProps = field ? { field, receiver, layoutKey } : null;

  return (
    <main
      className="tx-root fixed inset-0 overflow-hidden select-none"
      data-cursor={touch || reduced ? undefined : "particle"}
      ref={root}
    >
      {touch || reduced ? null : <ParticleCursor />}
      <canvas
        aria-hidden
        className="pointer-events-none fixed inset-0 h-full w-full"
        ref={canvas}
      />

      <div
        className="pointer-events-none fixed inset-0 origin-center will-change-transform"
        ref={lens}
      >
        <Resting
          receiver={receiver}
          ref={resting}
          revealed={revealed && stage === "live" && current.id === "home"}
        />
      </div>

      {stage === "live" && current.id === "home"
        ? BEAT_LIST.map((b, i) => (
            <p
              className="tx-fade pointer-events-none fixed inset-x-0 top-[calc(50%+min(9vw,96px))] px-8 text-center font-mono text-[12px] data-[on=true]:pointer-events-auto"
              data-on={beat === i}
              key={b.title}
              style={{
                transform: `translateX(${b.x * 100}vw)`,
                top: b.icon
                  ? "calc(50% + min(24vh, 200px))"
                  : b.portrait
                    ? "calc(50% + min(33vh, 290px))"
                    : undefined,
              }}
            >
              {beat === i && b.href ? (
                <a
                  className="tx-key"
                  href={b.href}
                  rel="noopener"
                  target="_blank"
                >
                  <SignalText text={b.caption} />
                </a>
              ) : null}
              {beat === i && !b.href ? <SignalText text={b.caption} /> : null}
            </p>
          ))
        : null}

      {stage === "live" && current.id === "home" && field ? (
        <PortraitThumb
          hidden={beat === 0 || !revealed}
          onHover={() => {
            receiver.play("avatar", { pan: 0.7, volume: 0.8 });
            field.glitch(0.25);
          }}
          onSelect={() => field.travelTo(BEAT_LIST[0].depth)}
        />
      ) : null}

      {stage === "live" && current.id === "home" ? (
        <p
          className="tx-fade pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] px-8 text-center font-mono text-[11px] sm:bottom-16"
          data-on={tuneHint && revealed && beat === -1}
          style={{ "--d": "1400ms" } as React.CSSProperties}
        >
          {tuneHint && revealed && touch ? (
            <SignalText
              delay={1400}
              text="Swipe sideways to tune · drag up to travel"
            />
          ) : null}
          {tuneHint && revealed && !touch ? (
            <span className="inline-flex items-center gap-2">
              <Kbd label="Left arrow">
                <IconArrowLeft aria-hidden />
              </Kbd>
              <Kbd label="Right arrow">
                <IconArrowRight aria-hidden />
              </Kbd>
              <SignalText
                delay={1400}
                text="to tune between frequencies · scroll to travel"
              />
            </span>
          ) : null}
        </p>
      ) : null}

      {stage === "gate" ? <Gate onEnter={enter} /> : null}

      {stage === "intro" ? (
        <>
          <p className="pointer-events-none fixed inset-x-0 top-[calc(2rem+env(safe-area-inset-top))] text-center font-mono text-[11px] text-[oklch(0.62_0_0)]">
            {caption ? (
              <SignalText text={`signal acquired · ${COORDS}`} />
            ) : null}
          </p>
          <button
            className="tx-key fixed right-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] font-mono text-[11px] sm:right-8 sm:bottom-7"
            onClick={() => skip.current()}
            type="button"
          >
            skip
          </button>
        </>
      ) : null}

      {stage === "live" && sceneProps ? (
        <>
          {current.id === "grid" ? <GridScene {...sceneProps} /> : null}
          {current.id === "describe" ? <DescribeScene {...sceneProps} /> : null}
          {current.id === "vihren" ? <VihrenScene {...sceneProps} /> : null}
          <Chrome
            muted={muted}
            onSound={toggleSound}
            onTune={tune}
            receiver={receiver}
            station={station}
            touch={touch}
          />
        </>
      ) : null}
    </main>
  );
}

function Gate({ onEnter }: { onEnter: (withSound: boolean) => void }) {
  return (
    <div className="fixed inset-0 flex flex-col items-center justify-center gap-10 px-6 text-center">
      <p className="font-mono text-[11px] text-[oklch(0.62_0_0)]">
        <SignalText text="incoming transmission" />
        <span className="tx-blink">_</span>
      </p>
      <div className="flex flex-col items-center gap-4 sm:flex-row sm:gap-0">
        <button
          className="px-5 py-2 text-[15px] text-[oklch(0.96_0_0)] transition-opacity hover:opacity-70"
          onClick={() => onEnter(true)}
          type="button"
        >
          Enter with sound
        </button>
        <span className="hidden h-4 w-px bg-[oklch(1_0_0/0.15)] sm:block" />
        <button
          className="tx-key px-5 py-2 text-[15px]"
          onClick={() => onEnter(false)}
          type="button"
        >
          Enter in silence
        </button>
      </div>
      <p className="fixed inset-x-0 bottom-[calc(2rem+env(safe-area-inset-bottom))] flex items-center justify-center gap-2 text-[12px] text-[oklch(0.5_0_0)]">
        <IconHeadphones aria-hidden size={14} />
        <SignalText text="Headphones on. The signal is faint." />
      </p>
    </div>
  );
}

function Chrome({
  station,
  muted,
  touch,
  onTune,
  onSound,
  receiver,
}: {
  muted: boolean;
  receiver: Receiver;
  onSound: () => void;
  onTune: (index: number) => void;
  station: number;
  touch: boolean;
}) {
  const current = STATIONS[station];
  const orbAnchors = useRef<(HTMLElement | null)[]>([]);
  return (
    <>
      <div className="fixed inset-x-0 top-0 flex items-start justify-between px-5 pt-[calc(1.25rem+env(safe-area-inset-top))] font-mono text-[11px] sm:px-8 sm:pt-7">
        <div className="flex flex-col items-start gap-1.5">
          <Identity onHome={() => onTune(0)} />
          <p className="text-[oklch(0.45_0_0)] tabular-nums">
            rx{" "}
            <NumberFlow
              format={{
                minimumFractionDigits: 3,
                maximumFractionDigits: 3,
                useGrouping: false,
              }}
              value={current.freq}
            />{" "}
            mhz
            <span className="text-[oklch(0.45_0_0)]">
              {" · "}
              {current.name.toLowerCase()}
            </span>
          </p>
        </div>
        <nav aria-label="Stations" className="relative hidden gap-5 sm:flex">
          <NavOrb active={station - 1} anchors={orbAnchors} />
          {STATIONS.slice(1).map((s, i) => (
            <button
              aria-current={station === i + 1}
              className="tx-key relative flex items-center gap-1.5"
              key={s.id}
              onClick={() => onTune(i + 1)}
              type="button"
            >
              {s.name}
              <span
                aria-hidden
                className="text-[9px] transition-opacity duration-300"
                ref={(el) => {
                  orbAnchors.current[i] = el;
                }}
                style={{ opacity: station === i + 1 ? 0 : 1 }}
              >
                ◇
              </span>
            </button>
          ))}
          {station === 0 ? null : (
            <span className="-my-1 ml-2">
              <Kbd label="Back to the hydrogen line" onClick={() => onTune(0)}>
                esc
              </Kbd>
            </span>
          )}
        </nav>
      </div>

      <div className="fixed inset-x-0 bottom-0 flex items-center justify-between px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] font-mono text-[11px] sm:px-8 sm:pb-7">
        <button
          className="tx-key flex items-center gap-2"
          onClick={onSound}
          type="button"
        >
          <Waveform height={14} receiver={receiver} width={30} />
          sound {muted ? "off" : "on"}
        </button>
        <div className="flex items-center gap-2.5">
          <Kbd label="Previous station" onClick={() => onTune(station - 1)}>
            <IconArrowLeft aria-hidden />
          </Kbd>
          <span className="px-1 text-[oklch(0.5_0_0)]">
            {touch ? "swipe" : "tune"}
          </span>
          <Kbd label="Next station" onClick={() => onTune(station + 1)}>
            <IconArrowRight aria-hidden />
          </Kbd>
        </div>
      </div>
    </>
  );
}
