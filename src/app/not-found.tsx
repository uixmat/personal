import Link from "next/link";

/** Off the dial: a quiet dead air page that tunes back home. */
export default function NotFound() {
  return (
    <main className="fixed inset-0 flex flex-col items-center justify-center gap-6 px-6 text-center">
      <p className="font-mono text-[11px] text-[oklch(0.55_0_0)]">
        404 · no carrier
      </p>
      <h1 className="text-[clamp(2.5rem,6vw,4.5rem)] font-semibold tracking-[-0.04em] text-[oklch(0.96_0_0)]">
        Signal lost.
      </h1>
      <Link
        className="font-mono text-[12px] text-[oklch(0.7_0_0)] underline decoration-[oklch(1_0_0/0.25)] underline-offset-4 transition-colors hover:text-[oklch(0.96_0_0)]"
        href="/"
      >
        Tune back in
      </Link>
    </main>
  );
}
