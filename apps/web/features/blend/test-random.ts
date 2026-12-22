/** Seeded random numbers, so simulated sprays and bubbles are the same on every test run. */
export function seeded(seed = 7): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
