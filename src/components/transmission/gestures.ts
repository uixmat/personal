/**
 * Who owns the current touch. A scene that needs a drag for itself (scrubbing
 * the snow chart) claims it on pointerdown, and the global gestures (station
 * swipes, the descent, the journey) leave that touch alone.
 */
let owner: string | null = null;

export function claimTouch(name: string) {
  owner = name;
}

/**
 * Release after the touch's own touchend has been dispatched: pointerup fires
 * first, and the swipe detector still needs to see the touch as claimed.
 */
export function releaseTouch(name: string) {
  setTimeout(() => {
    if (owner === name) {
      owner = null;
    }
  }, 0);
}

export const touchClaimed = () => owner !== null;
