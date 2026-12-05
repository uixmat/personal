import { type DependencyList, useEffect } from "react";
import { wait } from "./phrase";

export interface Sequence {
  /** Pause for `seconds`, cancellable. */
  pause: (seconds: number) => Promise<void>;
  signal: AbortSignal;
  /** Await a promise, then stop here if the sequence was cancelled. */
  step: <T>(promise: Promise<T>) => Promise<T>;
}

const CANCELLED = Symbol("cancelled");

/**
 * A cancellable async script tied to a component's lifetime. Re-running or
 * unmounting aborts the old run at its next `step`.
 */
export function useSequence(
  script: ((seq: Sequence) => Promise<void>) | null,
  deps: DependencyList
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: caller owns deps
  useEffect(() => {
    if (!script) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const step = async <T>(promise: Promise<T>) => {
      const value = await promise;
      if (signal.aborted) {
        throw CANCELLED;
      }
      return value;
    };
    const pause = (seconds: number) => step(wait(seconds, signal));
    script({ step, pause, signal }).catch((error: unknown) => {
      if (error !== CANCELLED && !signal.aborted) {
        throw error;
      }
    });
    return () => controller.abort(CANCELLED);
  }, deps);
}
