"use client";

import NumberFlow from "@number-flow/react";
import { useEffect, useRef, useState } from "react";
import type { Receiver } from "./audio";
import { QUOTES } from "./content";
import type { Field } from "./engine";
import { claimTouch, releaseTouch, touchClaimed } from "./gestures";
import { GridGame } from "./grid";
import { condense, dissolve, dust, phrase } from "./phrase";
import { useSequence } from "./sequence";
import { SignalText } from "./signal-text";
import {
  crosshairCount,
  dayFromX,
  SNOW,
  type SnowLayout,
  snowChart,
  snowLayout,
  totalAt,
  xOfDay,
  yOfTotal,
} from "./snow";
import { Descent } from "./vihren";

interface SceneProps {
  field: Field;
  layoutKey: number;
  receiver: Receiver;
}

function Attribution({ by, on }: { by: string; on: boolean }) {
  return (
    <p
      className="tx-fade pointer-events-none fixed inset-x-0 bottom-[22%] text-center font-mono text-[12px]"
      data-on={on}
    >
      {on ? <SignalText text={by} /> : null}
    </p>
  );
}

function Hint({ text }: { text: string }) {
  return (
    <p className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] px-8 text-center font-mono text-[11px] sm:bottom-10">
      <SignalText key={text} text={text} />
    </p>
  );
}

export function GridScene({ field, receiver, layoutKey }: SceneProps) {
  const [progress, setProgress] = useState(0);
  const [complete, setComplete] = useState(false);
  const last = useRef(0);
  const game = useRef<GridGame | null>(null);
  const bar = useRef<(value: number, moving: boolean) => void>(() => undefined);

  useSequence(
    async ({ step, pause, signal }) => {
      setComplete(false);
      setProgress(0);
      field.tween("repel", 0, 0.6);
      field.tween("scale", 1.5, 1.5);
      field.tween("haze", 0.25, 1.5);
      signal.addEventListener("abort", () => {
        game.current = null;
        field.tween("scale", 1, 1);
        field.tween("haze", 0.6, 1);
      });
      await step(dissolve(field, 1));
      const g = new GridGame(
        field,
        receiver,
        (p) => {
          bar.current(p, false);
          const now = performance.now();
          if (now - last.current > 120) {
            last.current = now;
            setProgress(p);
          }
        },
        (done) => {
          if (done) {
            setProgress(1);
          }
          setComplete(done);
          if (done) {
            field.glitch(0.5);
            receiver.play("static", { volume: 0.6 });
          }
        }
      );
      signal.addEventListener("abort", () => g.stop());
      await step(condense(field, g.targets(), 2.2, 0));
      await pause(0.1);
      g.start();
      game.current = g;
    },
    [field, receiver, layoutKey]
  );

  // Scroll, a vertical drag or the down/up keys set the quote (and unset it).
  useEffect(() => {
    const go = (delta: number) => {
      game.current?.scroll(delta);
      bar.current(-1, true);
    };
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        go(e.deltaY / 2400);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      const delta = {
        ArrowDown: 0.08,
        ArrowUp: -0.08,
        " ": 0.12,
        PageDown: 0.2,
        PageUp: -0.2,
      }[e.key];
      if (delta) {
        e.preventDefault();
        go(delta);
      }
    };
    let y0 = 0;
    const onStart = (e: TouchEvent) => {
      y0 = e.touches[0].clientY;
    };
    const onMove = (e: TouchEvent) => {
      const y = e.touches[0].clientY;
      go((y0 - y) / 900);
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
  }, []);

  return (
    <>
      <GlitchBar complete={complete} control={bar} />
      <Attribution by={`— ${QUOTES.grid.by}`} on={complete} />
      {complete ? null : (
        <Hint text="Scroll to set the grid. Scroll back to break it." />
      )}
      <p className="pointer-events-none fixed top-[calc(7.4rem+env(safe-area-inset-top))] sm:top-[calc(7.9rem+env(safe-area-inset-top))] left-5 font-mono text-[11px] text-[oklch(0.5_0_0)] tabular-nums sm:left-8">
        registered{" "}
        <NumberFlow
          format={{ style: "percent", maximumFractionDigits: 0 }}
          value={progress}
        />
      </p>
    </>
  );
}

/**
 * The Grid's progress, as a received signal: a hairline that fills with how
 * much of the quote is registered. It tears while the scroll moves (slices
 * jump sideways, the head splits into red and cyan, a few cells drop out),
 * settles when you stop, and gives way to the author once it's full.
 */
function GlitchBar({
  complete,
  control,
}: {
  complete: boolean;
  control: React.RefObject<(value: number, moving: boolean) => void>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const tears = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let value = 0;
    let shown = 0;
    let energy = 0;
    let raf = 0;
    let last = performance.now();
    control.current = (v, moving) => {
      if (v >= 0) {
        value = v;
      }
      if (moving) {
        energy = Math.min(1, energy + 0.35);
      }
    };
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      shown += (value - shown) * (1 - Math.exp(-dt * 10));
      energy *= Math.exp(-dt * 3.5);
      // Idle, it still catches the odd burst of interference.
      const burst = Math.random() < 0.012 ? 0.5 : 0;
      const g = Math.max(energy, burst);
      if (fill.current) {
        fill.current.style.transform = `scaleX(${shown})`;
      }
      if (head.current) {
        const split = g * 4;
        head.current.style.left = `${shown * 100}%`;
        head.current.style.boxShadow = `${-split}px 0 0 oklch(0.62 0.22 25 / ${0.9 * g}), ${split}px 0 0 oklch(0.72 0.15 220 / ${0.9 * g}), 0 0 ${6 + g * 10}px oklch(0.85 0.05 270 / 0.7)`;
      }
      const t = tears.current;
      if (t) {
        for (const el of t.children as HTMLCollectionOf<HTMLElement>) {
          if (Math.random() < g * 0.5) {
            const at = Math.random() * shown;
            el.style.left = `${at * 100}%`;
            el.style.width = `${(4 + Math.random() * 40).toFixed(0)}px`;
            el.style.transform = `translate(${((Math.random() - 0.5) * 24 * g).toFixed(1)}px, ${(Math.random() < 0.5 ? -1 : 1) * (1 + Math.random() * 3 * g)}px)`;
            el.style.opacity = String(0.4 + Math.random() * 0.6);
            el.style.background =
              Math.random() < 0.5
                ? "oklch(0.62 0.22 25 / 0.8)"
                : Math.random() < 0.5
                  ? "oklch(0.72 0.15 220 / 0.8)"
                  : "oklch(0.07 0 0)";
          } else if (Math.random() < 0.3) {
            el.style.opacity = "0";
          }
        }
      }
      if (root.current) {
        root.current.style.translate =
          g > 0.3 && Math.random() < g * 0.4
            ? `${((Math.random() - 0.5) * 6 * g).toFixed(1)}px 0`
            : "";
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [control]);

  return (
    <div
      aria-hidden
      className="tx-fade pointer-events-none fixed bottom-[calc(22%+2.25rem)] left-1/2 w-[min(320px,60vw)] -translate-x-1/2"
      data-on={!complete}
    >
      <div className="relative h-[3px]" ref={root}>
        <div className="absolute inset-x-0 top-[1px] h-px bg-[oklch(1_0_0/0.12)]" />
        <div
          className="absolute inset-x-0 top-[1px] h-px origin-left bg-[oklch(0.94_0.01_270)]"
          ref={fill}
          style={{ transform: "scaleX(0)" }}
        />
        <div
          className="absolute top-0 h-[3px] w-[3px] -translate-x-1/2 rounded-full bg-white"
          ref={head}
        />
        <div ref={tears}>
          {Array.from({ length: 6 }, (_, k) => (
            <span
              className="absolute top-0 h-[3px]"
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed set of tear slices
              key={k}
              style={{ opacity: 0 }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

const EXAMPLES = [
  "I'm running out of time",
  "My team ships but nothing lands",
  "I can't decide what to build next",
  "I've stopped enjoying the work",
  "Everything feels urgent",
];

/**
 * The input's placeholder as a received signal: an example problem that
 * shimmers, then glitches through other scripts into the next one.
 */
function ExamplePlaceholder() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const id = window.setInterval(
      () => setIndex((i) => (i + 1) % EXAMPLES.length),
      4200
    );
    return () => clearInterval(id);
  }, []);
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-0 pb-2 text-center text-[18px]"
    >
      <SignalText key={index} text={EXAMPLES[index]} />
    </span>
  );
}

type DescribePhase = "ask" | "sending" | "reply" | "answered";

export function DescribeScene({ field, receiver, layoutKey }: SceneProps) {
  const [phase, setPhase] = useState<DescribePhase>("ask");
  const [sent, setSent] = useState<{ id: number; text: string } | null>(null);
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useSequence(
    async ({ step, pause, signal }) => {
      const wind = field.uniforms.uWind.value;
      signal.addEventListener("abort", () => wind.set(240, 10));
      field.tween("repel", 0.4, 0.6);

      if (sent === null) {
        setPhase("ask");
        await step(dissolve(field, 1));
        await step(
          condense(
            field,
            phrase(field, ["What is the problem?"], {
              maxSize: 0.11,
              centerY: field.h * 0.08,
            }),
            2.4,
            0.02
          )
        );
        input.current?.focus({ preventScroll: true });
        return;
      }

      setPhase("sending");
      // Ask while the words are still on screen; the reply is the receiver's.
      const reply = fetch("/api/describe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ problem: sent.text }),
        signal,
      })
        .then((r) => r.json() as Promise<{ reply: string | null }>)
        .then((r) => r.reply)
        .catch(() => null);

      await step(
        condense(
          field,
          phrase(field, [sent.text], {
            maxSize: 0.12,
            centerY: field.h * 0.06,
          }),
          1.8,
          0
        )
      );
      await pause(1.3);
      receiver.play("transmit");
      // The databend hums under the wait, however long the answer takes.
      receiver.hold("think", true);
      signal.addEventListener("abort", () => receiver.hold("think", false));
      await pause(0.3);
      // Out it goes: carried up and away, receding until it is only dust.
      wind.set(0, 520);
      receiver.play("dissolve");
      await step(dissolve(field, 3));
      field.setTargets(dust(field, 0.4));
      field.tween("morph", 1, 2.5);
      const answer = await step(
        Promise.race([
          reply,
          new Promise<null>((r) => setTimeout(() => r(null), 7000)),
        ])
      );
      receiver.hold("think", false);
      await pause(0.6);
      wind.set(240, 10);
      receiver.play("static");
      field.glitch(1);
      await pause(0.5);

      if (answer) {
        setPhase("reply");
        receiver.play("static", { volume: 0.5 });
        // The reply arrives as data while it condenses into words.
        receiver.play("decode", { volume: 0.5, seconds: 2.6 });
        field.glitch(0.6);
        await step(
          condense(
            field,
            phrase(field, [answer], {
              maxSize: 0.075,
              centerY: field.h * 0.06,
            }),
            2.6,
            0
          )
        );
        await pause(Math.min(6, 2.5 + answer.length * 0.04));
        receiver.play("dissolve", { volume: 0.6 });
        await step(dissolve(field, 2));
      }

      receiver.play("static", { volume: 0.5 });
      field.glitch(0.6);
      await step(
        condense(
          field,
          phrase(field, [QUOTES.describe.text], {
            maxSize: 0.1,
            centerY: field.h * 0.06,
          }),
          2.6,
          0
        )
      );
      setPhase("answered");
    },
    [field, receiver, layoutKey, sent]
  );

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || phase !== "ask") {
      return;
    }
    receiver.play("click");
    setDraft("");
    input.current?.blur();
    setSent((prev) => ({ text, id: (prev?.id ?? 0) + 1 }));
  };

  return (
    <>
      <Attribution by={`— ${QUOTES.describe.by}`} on={phase === "answered"} />
      <p
        className="tx-fade pointer-events-none fixed inset-x-0 top-[30%] text-center font-mono text-[11px] text-[oklch(0.55_0_0)]"
        data-on={phase === "reply"}
      >
        {phase === "reply" ? (
          <SignalText text="reply received · 1665.402 mhz" />
        ) : null}
      </p>
      <form
        className="tx-fade fixed inset-x-0 bottom-[calc(7.5rem+env(safe-area-inset-bottom))] mx-auto w-[min(26rem,calc(100%-3rem))] sm:bottom-[18%]"
        data-on={phase === "ask"}
        onSubmit={submit}
      >
        <label className="sr-only" htmlFor="tx-problem">
          Describe a problem
        </label>
        {draft ? null : <ExamplePlaceholder />}
        <input
          autoComplete="off"
          className="relative w-full border-b border-[oklch(1_0_0/0.18)] bg-transparent pb-2 text-center text-[18px] text-[oklch(0.96_0_0)] caret-[oklch(0.96_0_0)] outline-none focus:border-[oklch(1_0_0/0.5)]"
          disabled={phase !== "ask"}
          enterKeyHint="send"
          id="tx-problem"
          maxLength={60}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Esc still goes home; every other key stays in the field.
            if (e.key === "Escape") {
              e.currentTarget.blur();
              return;
            }
            e.stopPropagation();
          }}
          ref={input}
          spellCheck={false}
          value={draft}
        />
      </form>
    </>
  );
}

type VihrenMode = "terrain" | "to-chart" | "chart" | "to-terrain";

export function VihrenScene({ field, receiver, layoutKey }: SceneProps) {
  const [ready, setReady] = useState(false);
  const [landed, setLanded] = useState(false);
  const [chart, setChart] = useState<SnowLayout | null>(null);
  const label = useRef<HTMLDivElement>(null);
  const altitude = useRef<HTMLSpanElement>(null);
  const descent = useRef<Descent | null>(null);

  useSequence(
    async ({ step, signal }) => {
      setReady(false);
      setLanded(false);
      setChart(null);
      field.tween("repel", 0, 0.6);
      const lampRadius = field.w < 768 ? 190 : 280;
      field.uniforms.uLightRadius.value = lampRadius;
      const wind = field.uniforms.uWind.value;
      signal.addEventListener("abort", () => {
        descent.current = null;
        field.tween("light", 0, 0.8);
        field.tween("fall", 9, 1);
        field.tween("haze", 0.6, 1);
        wind.set(240, 10);
        field.setFrameHook(null);
      });
      const loading = Descent.create(field);
      await step(dissolve(field, 1));
      const d = await step(loading);
      receiver.play("dissolve", { volume: 0.6 });
      await step(condense(field, d.targets(), 2.6, 0));
      descent.current = d;
      setReady(true);

      // With no hand on the lamp once landed, it wanders the ridge alone.
      let idle = 0;
      let t = 0;
      let wasLanded = false;
      let mode: VihrenMode = "terrain";
      const moved = () => {
        idle = 0;
      };
      window.addEventListener("pointermove", moved);
      signal.addEventListener("abort", () =>
        window.removeEventListener("pointermove", moved)
      );

      // Keep scrolling past the summit and the ridge breaks up into last
      // winter's snowfall; scroll back and it settles into the mountain again.
      const toChart = async () => {
        mode = "to-chart";
        receiver.play("dissolve", { volume: 0.6 });
        field.tween("light", 0, 1.2);
        field.uniforms.uLightRadius.value = 120;
        await dissolve(field, 1.4);
        if (signal.aborted) {
          return;
        }
        setChart(snowLayout(field));
        await condense(field, snowChart(field), 2.6, 0);
        if (!signal.aborted && mode === "to-chart") {
          mode = "chart";
        }
      };
      const toTerrain = async () => {
        mode = "to-terrain";
        setChart(null);
        field.uniforms.uLightRadius.value = lampRadius;
        await dissolve(field, 1.2);
        if (signal.aborted) {
          return;
        }
        await condense(field, d.targets(), 2.4, 0);
        if (!signal.aborted && mode === "to-terrain") {
          mode = "terrain";
        }
      };

      let prevProgress = d.progress;
      signal.addEventListener("abort", () => receiver.scrub(0));
      field.setFrameHook((dt) => {
        const frame = d.step(dt, mode === "terrain");
        const p = d.progress;
        // Falling toward the ridge plays the databend forward; climbing back
        // out plays it reversed, as loud as the scroll is fast.
        receiver.scrub((p - prevProgress) / Math.max(dt, 0.001) / 0.5);
        prevProgress = p;
        idle += dt;
        t += dt;
        if (mode === "terrain" && p > 1.12) {
          toChart();
        } else if ((mode === "chart" || mode === "to-chart") && p < 1.05) {
          toTerrain();
        }
        if (mode === "terrain") {
          field.uniforms.uLight.value =
            0.85 * Math.min(1, Math.max(0, (p - 0.8) / 0.2));
          field.uniforms.uFocus.value = 0;
        }
        field.uniforms.uFall.value = 9 + 30 * Math.min(1, p);
        const el = label.current;
        if (el) {
          el.style.transform = `translate(calc(-50% + ${frame.peak.x}px), calc(-100% + ${-frame.peak.y}px))`;
          el.style.opacity =
            mode === "terrain" ? String(p > 0.3 ? 1 : p / 0.3) : "0";
        }
        if (altitude.current) {
          altitude.current.textContent = Math.round(
            frame.altitude
          ).toLocaleString("en");
        }
        const isLanded = p > 0.92;
        if (isLanded !== wasLanded) {
          wasLanded = isLanded;
          setLanded(isLanded);
        }
        if (mode === "terrain" && isLanded && idle > 2.5) {
          const x = frame.peak.x + Math.sin(t * 0.21) * field.w * 0.28;
          const y = frame.peak.y - 90 + Math.cos(t * 0.33) * 90;
          field.pointer(x + field.w / 2, field.h / 2 - y);
        }
      });
    },
    [field, receiver, layoutKey]
  );

  // Scroll, keys or a vertical drag fall toward the ridge (and climb back).
  useEffect(() => {
    const go = (delta: number) => descent.current?.travel(delta);
    const onWheel = (e: WheelEvent) => go(e.deltaY / 2600);
    const onKey = (e: KeyboardEvent) => {
      const step = { ArrowDown: 0.12, ArrowUp: -0.12, " ": 0.2 }[e.key];
      if (step) {
        e.preventDefault();
        go(step);
      }
    };
    let y0 = 0;
    const onStart = (e: TouchEvent) => {
      y0 = e.touches[0].clientY;
    };
    const onMove = (e: TouchEvent) => {
      const y = e.touches[0].clientY;
      // A finger scrubbing the chart isn't asking to climb back up.
      if (!touchClaimed()) {
        go((y0 - y) / 900);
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
  }, []);

  return (
    <>
      <div
        className="pointer-events-none fixed top-1/2 left-1/2 flex flex-col items-center gap-1.5 pb-2 font-mono text-[11px] text-[oklch(0.75_0_0)]"
        ref={label}
        style={{ opacity: 0 }}
      >
        <SignalText
          key={landed ? "v" : "p"}
          text={landed ? "Vihren · 2914 m" : "Pirin"}
        />
        <span className="h-5 w-px bg-[oklch(1_0_0/0.35)]" />
      </div>
      <p
        className="tx-fade pointer-events-none fixed top-[calc(7.4rem+env(safe-area-inset-top))] sm:top-[calc(7.9rem+env(safe-area-inset-top))] left-5 font-mono text-[11px] text-[oklch(0.5_0_0)] tabular-nums sm:left-8"
        data-on={ready}
      >
        altitude <span ref={altitude}>5,000</span> km
      </p>
      {chart ? (
        <SnowOverlay field={field} layout={chart} />
      ) : (
        <Hint
          text={
            landed
              ? "Pirin after midnight. Move to find the ridge. Keep scrolling for the snow."
              : "Scroll to descend."
          }
        />
      )}
    </>
  );
}

const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "short" });
const MONTHS = ["Nov", "Dec", "Jan", "Feb", "Mar", "Apr"];

/**
 * The DOM half of the snow chart: title, legend, month axis, the tooltip and
 * Bklit's NumberFlow date pill. The crosshair itself is particles: a thin
 * stream of light that fades out at the top and bottom. Everything that
 * tracks the cursor rides one eased position, updated every frame.
 */
function SnowOverlay({ field, layout }: { field: Field; layout: SnowLayout }) {
  const [day, setDay] = useState<number | null>(null);
  const dayRef = useRef<number | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLSpanElement>(null);
  const priorDot = useRef<HTMLSpanElement>(null);
  const recentEnd = Math.round(SNOW.recent.days.at(-1)?.total ?? 0);
  const priorEnd = Math.round(SNOW.prior.days.at(-1)?.total ?? 0);
  const px = (x: number) => `calc(50% + ${x}px)`;
  const py = (y: number) => `calc(50% - ${y}px)`;

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const x = e.clientX - field.w / 2;
      const y = field.h / 2 - e.clientY;
      const inside =
        x >= layout.left - 20 &&
        x <= layout.left + layout.width + 20 &&
        y >= layout.bottom - 60 &&
        y <= layout.bottom + layout.height + 60;
      if (!inside) {
        dayRef.current = null;
        setDay(null);
        field.tween("light", 0, 0.4);
        return;
      }
      const d = Math.round(dayFromX(layout, x));
      dayRef.current = d;
      setDay(d);
      field.tween("light", 0.55, 0.25);
    };
    // On touch, a finger that lands on the chart scrubs it: the drag is the
    // chart's, not a station swipe or a climb back to the ridge.
    const down = (e: PointerEvent) => {
      move(e);
      if (e.pointerType !== "mouse" && dayRef.current !== null) {
        claimTouch("chart");
      }
    };
    const up = () => releaseTouch("chart");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      releaseTouch("chart");
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", down);
      field.tween("light", 0, 0.4);
    };
  }, [field, layout]);

  // One eased day drives the particle crosshair, the dots, the tooltip, the
  // date pill and the lamp that brightens nearby particles.
  useEffect(() => {
    const count = crosshairCount(field.n);
    const top = layout.bottom + layout.height + 40;
    const span = top - (layout.bottom - 24);
    let eased: number | null = null;
    let shown = 0;
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const d = dayRef.current;
      if (d !== null) {
        eased =
          eased === null ? d : eased + (d - eased) * (1 - Math.exp(-dt * 9));
      }
      shown += ((d === null ? 0 : 1) - shown) * (1 - Math.exp(-dt * 8));
      const e = eased ?? 0;
      const x = xOfDay(layout, e);
      const y = yOfTotal(layout, totalAt(SNOW.recent.days, e));
      const yPrior = yOfTotal(layout, totalAt(SNOW.prior.days, e));

      const t = now / 1000;
      for (let i = 0; i < count; i += 1) {
        const u = (i / count + t * 0.04 + ((i * 0.618_033_9) % 1) * 0.02) % 1;
        const fade = Math.sin(Math.PI * u) ** 1.8;
        const jitter = (((i * 0.618_033_9) % 1) - 0.5) * 1.4;
        field.write(
          i,
          x + jitter,
          layout.bottom - 24 + u * span,
          0,
          0.8 * fade * shown
        );
      }
      field.flag(count);
      if (d !== null) {
        field.pointer(x + field.w / 2, field.h / 2 - y);
      }

      const opacity = String(shown);
      const flip = x > layout.left + layout.width * 0.7;
      if (tip.current) {
        tip.current.style.left = px(x);
        tip.current.style.top = py(y + 18);
        tip.current.style.opacity = opacity;
        tip.current.style.transform = `translate(${flip ? "calc(-100% - 14px)" : "14px"}, -100%)`;
      }
      if (pill.current) {
        pill.current.style.left = px(x);
        pill.current.style.opacity = opacity;
      }
      if (dot.current) {
        dot.current.style.left = px(x);
        dot.current.style.top = py(y);
        dot.current.style.opacity = opacity;
      }
      if (priorDot.current) {
        priorDot.current.style.left = px(x);
        priorDot.current.style.top = py(yPrior);
        priorDot.current.style.opacity = opacity;
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      for (let i = 0; i < count; i += 1) {
        field.write(i, layout.left, layout.bottom, 0, 0);
      }
      field.flag(count);
    };
  }, [field, layout]);

  const recent = SNOW.recent.days[day ?? 0];
  const prior = SNOW.prior.days[day ?? 0];

  return (
    <div className="pointer-events-none fixed inset-0 font-mono text-[11px]">
      <div
        className="absolute flex flex-col gap-1.5"
        style={{
          left: px(layout.left),
          bottom: `calc(50% + ${layout.bottom + layout.height + 28}px)`,
        }}
      >
        <span className="font-sans text-[15px] text-[oklch(0.92_0_0)]">
          <SignalText text="Snowfall at Bansko, 2000 m" />
        </span>
        <span className="flex gap-4 text-[oklch(0.6_0_0)]">
          <span>
            <span className="text-[oklch(0.95_0_0)]">━</span>{" "}
            {SNOW.recent.label} · {recentEnd} cm
          </span>
          <span>
            <span className="text-[oklch(0.6_0_0)]">┅</span> {SNOW.prior.label}{" "}
            · {priorEnd} cm
          </span>
        </span>
      </div>

      {MONTHS.map((m, i) => (
        <span
          className="absolute -translate-x-1/2 pt-2 text-[oklch(0.5_0_0)] transition-opacity duration-300"
          key={m}
          style={{
            left: px(layout.left + (layout.width * i) / 6 + layout.width / 12),
            top: py(layout.bottom),
            opacity: day === null ? 1 : 0.25,
          }}
        >
          {m}
        </span>
      ))}

      {[0.5, 1].map((f) => (
        <span
          className="absolute -translate-y-1/2 pr-2 text-right text-[oklch(0.45_0_0)]"
          key={f}
          style={{
            right: `calc(50% - ${layout.left}px)`,
            top: py(layout.bottom + layout.height * f),
          }}
        >
          {Math.round(layout.max * f)}
        </span>
      ))}

      <div
        className="tx-glass-pill absolute -translate-x-1/2"
        ref={pill}
        style={{ top: `calc(${py(layout.bottom)} + 8px)`, opacity: 0 }}
      >
        <NumberFlow value={new Date(recent.date).getDate()} />
        <span className="tx-month" key={recent.date.slice(0, 7)}>
          {monthLabel.format(new Date(recent.date))}
        </span>
      </div>

      <span
        className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_10px_2px_white]"
        ref={dot}
        style={{ opacity: 0 }}
      />
      <span
        className="absolute size-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[oklch(0.7_0_0)]"
        ref={priorDot}
        style={{ opacity: 0 }}
      />
      <div
        className="tx-kbd absolute flex flex-col items-start gap-1 whitespace-nowrap"
        ref={tip}
        style={{ height: "auto", padding: "8px 12px", opacity: 0 }}
      >
        <span className="text-[oklch(0.6_0_0)]">
          <NumberFlow value={new Date(recent.date).getDate()} />{" "}
          {monthLabel.format(new Date(recent.date))}
        </span>
        <span className="text-[13px] text-[oklch(0.97_0_0)] tabular-nums">
          <NumberFlow value={Math.round(recent.total)} /> cm
        </span>
        <span className="text-[oklch(0.55_0_0)] tabular-nums">
          last winter <NumberFlow value={Math.round(prior.total)} /> cm
        </span>
      </div>

      <p
        className="absolute inset-x-0 text-center text-[10px] text-[oklch(0.42_0_0)]"
        style={{ top: `calc(50% - ${layout.bottom}px + 48px)` }}
      >
        {SNOW.source}
      </p>
    </div>
  );
}
