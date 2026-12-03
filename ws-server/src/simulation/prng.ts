/**
 * Small, dependency-free seeded pseudo-random number generators.
 *
 * mulberry32 is a well-known 32-bit generator: fast, deterministic across platforms and good
 * enough for simulation noise. It is NOT cryptographically secure and must never be used for
 * security purposes.
 */

export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Standard normal variate (mean 0, standard deviation 1). */
  normal(): number;
}

/** Returns a mulberry32 generator producing uniform floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Derives an independent 32-bit seed for a numbered sub-stream (e.g. one per parking lot),
 * using the splitmix32 finaliser so that neighbouring stream ids give unrelated seeds.
 */
export function deriveSeed(baseSeed: number, streamId: number): number {
  let z = (baseSeed ^ Math.imul(streamId + 1, 0x9e3779b9)) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

/** Creates a seeded generator with uniform and normal (Box–Muller) sampling. */
export function createRng(seed: number): Rng {
  const uniform = mulberry32(seed);
  let spare: number | null = null;

  return {
    next: uniform,
    normal(): number {
      if (spare !== null) {
        const value = spare;
        spare = null;
        return value;
      }
      // 1 - u keeps the argument of log strictly positive.
      const u1 = 1 - uniform();
      const u2 = uniform();
      const radius = Math.sqrt(-2 * Math.log(u1));
      const angle = 2 * Math.PI * u2;
      spare = radius * Math.sin(angle);
      return radius * Math.cos(angle);
    },
  };
}
