"use client";

import { useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

const KATAKANA =
  "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン";
const CYRILLIC = "БГДЖЗИЙЛПФЦЧШЩЪЫЬЭЮЯ";
const GREEK = "ΓΔΘΛΞΠΣΦΨΩαβγδεζηθλμξπσφψω";
const POOLS = [KATAKANA, CYRILLIC, GREEK];
const DECODE = "░▒▚▞/\\|-_=+<>01";

const pick = (s: string) => s[Math.floor(Math.random() * s.length)];

/**
 * Small type that behaves like a received signal: it decodes in, carries a
 * faint shimmer, and every few seconds a handful of letters drop into
 * katakana, Cyrillic or Greek for a frame or two with an RGB split.
 */
export function SignalText({
  text,
  className,
  delay = 0,
}: {
  className?: string;
  delay?: number;
  text: string;
}) {
  const reduced = useReducedMotion() ?? false;
  const [shown, setShown] = useState(reduced ? text : "");
  const [glitching, setGlitching] = useState(false);

  // Decode in.
  useEffect(() => {
    if (reduced) {
      setShown(text);
      return;
    }
    let raf = 0;
    let frame = 0;
    const start = performance.now() + delay;
    const tick = (now: number) => {
      const t = now - start;
      if (t >= 0) {
        frame += 1;
        const settled = Math.floor(t / 26);
        setShown(
          [...text]
            .map((c, i) => {
              if (i < settled || c === " ") {
                return c;
              }
              if (i > settled + 6) {
                return "";
              }
              return DECODE[(i * 7 + frame) % DECODE.length];
            })
            .join("")
        );
        if (settled >= text.length) {
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text, delay, reduced]);

  // Idle interference.
  useEffect(() => {
    if (reduced) {
      return;
    }
    let id = 0;
    let restore = 0;
    const schedule = () => {
      id = window.setTimeout(
        () => {
          const pool = POOLS[Math.floor(Math.random() * POOLS.length)];
          const chars = [...text];
          const swaps =
            1 + Math.floor(Math.random() * Math.min(4, chars.length / 4));
          for (let s = 0; s < swaps; s += 1) {
            const i = Math.floor(Math.random() * chars.length);
            if (chars[i] !== " ") {
              chars[i] = pick(pool);
            }
          }
          setShown(chars.join(""));
          setGlitching(true);
          restore = window.setTimeout(
            () => {
              setShown(text);
              setGlitching(false);
              schedule();
            },
            90 + Math.random() * 140
          );
        },
        delay + 2500 + Math.random() * 5000
      );
    };
    schedule();
    return () => {
      clearTimeout(id);
      clearTimeout(restore);
    };
  }, [text, delay, reduced]);

  return (
    <span className={className}>
      <span className="sr-only">{text}</span>
      <span aria-hidden className="tx-signal" data-glitch={glitching}>
        {shown || " "}
      </span>
    </span>
  );
}
