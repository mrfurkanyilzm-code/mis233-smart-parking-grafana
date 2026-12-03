import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createRng, deriveSeed, mulberry32 } from '../src/simulation/prng.ts';

function take(generator: () => number, count: number): number[] {
  return Array.from({ length: count }, generator);
}

describe('seeded PRNG', () => {
  it('reproduces the same sequence for the same seed', () => {
    assert.deepEqual(take(mulberry32(1234), 50), take(mulberry32(1234), 50));
    const a = createRng(99);
    const b = createRng(99);
    assert.deepEqual(take(() => a.normal(), 50), take(() => b.normal(), 50));
  });

  it('produces different sequences for different seeds', () => {
    assert.notDeepEqual(take(mulberry32(1), 20), take(mulberry32(2), 20));
  });

  it('produces uniform values in [0, 1) with a plausible mean', () => {
    const values = take(mulberry32(7), 100_000);
    assert.ok(values.every((v) => v >= 0 && v < 1));
    const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
    assert.ok(Math.abs(mean - 0.5) < 0.01, `mean ${mean}`);
  });

  it('produces approximately standard normal values', () => {
    const rng = createRng(2026);
    const values = take(() => rng.normal(), 100_000);
    const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
    const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
    assert.ok(values.every(Number.isFinite));
    assert.ok(Math.abs(mean) < 0.02, `mean ${mean}`);
    assert.ok(Math.abs(Math.sqrt(variance) - 1) < 0.02, `std ${Math.sqrt(variance)}`);
  });

  it('derives distinct, deterministic sub-stream seeds', () => {
    const seeds = Array.from({ length: 16 }, (_, stream) => deriveSeed(42, stream));
    assert.equal(new Set(seeds).size, seeds.length);
    assert.deepEqual(seeds, Array.from({ length: 16 }, (_, stream) => deriveSeed(42, stream)));
    assert.ok(seeds.every((seed) => Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff));
  });
});
