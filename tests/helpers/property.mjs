// Zero-dependency property-based testing harness (M5 acceptance, workstream F).
//
// The repository runs offline on plain `node`, so this module is the repo's
// fast-check equivalent: a deterministic, seeded generator harness with many
// cases per property and the exact failing case (seed, index, drawn values)
// in every failure message. Pure rules — qualification, scoring, parsing,
// validation, price attribution and funnel arithmetic — are proven with
// properties here instead of hand-picked examples.
//
// Usage:
//
//   import { forAll, gen } from './property.mjs';
//   import assert from 'node:assert/strict';
//
//   forAll('a rule is stable', { seed: 20261213, cases: 200 },
//     [gen.int(1, 100)], (value) => {
//       assert.equal(rule(value), rule(value));
//     });
//
// Every property runs from a fixed seed, so a failure on one machine fails on
// every machine, and the printed seed + case index reproduce the exact draw.
// Never re-seed a failing property to make it green: fix the rule or freeze
// the new expectation deliberately.

/** Deterministic PRNG (mulberry32): same seed, same sequence, everywhere. */
export function createRng(seed) {
  let state = (Number(seed) >>> 0) || 0x9e3779b9;
  return function next() {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const gen = {
  constant: (value, name = 'constant') => ({ name, draw: () => value }),

  int: (min, max, name = `int(${min}..${max})`) => ({
    name,
    draw: (rng) => min + Math.floor(rng() * (max - min + 1)),
  }),

  bool: (name = 'bool') => ({ name, draw: (rng) => rng() < 0.5 }),

  pick: (values, name = `pick(${values.length} values)`) => ({
    name,
    draw: (rng) => values[Math.floor(rng() * values.length)],
  }),

  oneOf: (generators, name = `oneOf(${generators.length} generators)`) => ({
    name,
    draw: (rng) => generators[Math.floor(rng() * generators.length)].draw(rng),
  }),

  maybe: (generator, skipProbability = 0.5, name) => ({
    name: name ?? `maybe(${generator.name})`,
    draw: (rng) => (rng() < skipProbability ? null : generator.draw(rng)),
  }),

  letters: ({ min = 1, max = 12, alphabet = 'abcdefghijklmnopqrstuvwxyz', name = 'letters' } = {}) => ({
    name,
    draw: (rng) => {
      const length = min + Math.floor(rng() * (max - min + 1));
      let out = '';
      for (let i = 0; i < length; i += 1) out += alphabet[Math.floor(rng() * alphabet.length)];
      return out;
    },
  }),

  hex: ({ length = 20, name = 'hex' } = {}) => ({
    name,
    draw: (rng) => {
      let out = '';
      for (let i = 0; i < length; i += 1) out += '0123456789abcdef'[Math.floor(rng() * 16)];
      return out;
    },
  }),

  words: ({ minWords = 1, maxWords = 4, minWordLength = 2, maxWordLength = 10, name = 'words' } = {}) => ({
    name,
    draw: (rng) => {
      const count = minWords + Math.floor(rng() * (maxWords - minWords + 1));
      const parts = [];
      for (let i = 0; i < count; i += 1) {
        const length = minWordLength + Math.floor(rng() * (maxWordLength - minWordLength + 1));
        let word = '';
        for (let j = 0; j < length; j += 1) word += 'abcdefghijklmnopqrstuvwxyz'[Math.floor(rng() * 26)];
        parts.push(word);
      }
      return parts.join(' ');
    },
  }),

  array: (generator, { min = 0, max = 4, name = `array(${generator.name})` } = {}) => ({
    name,
    draw: (rng) => {
      const length = min + Math.floor(rng() * (max - min + 1));
      const out = [];
      for (let i = 0; i < length; i += 1) out.push(generator.draw(rng));
      return out;
    },
  }),
};

/** In-place Fisher-Yates shuffle driven by the seeded RNG. */
export function shuffle(values, rng) {
  const out = [...values];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const swap = out[i];
    out[i] = out[j];
    out[j] = swap;
  }
  return out;
}

/**
 * Run `predicate(...values)` over `cases` deterministic draws of
 * `generators`. Throws with the full reproducible case on the first
 * failure; returns the number of cases run on success.
 */
export function forAll(label, { seed = 1, cases = 200 }, generators, predicate) {
  if (!Array.isArray(generators) || generators.length === 0) {
    throw new TypeError(`forAll(${label}): generators must be a non-empty array`);
  }
  if (typeof predicate !== 'function') {
    throw new TypeError(`forAll(${label}): predicate must be a function`);
  }
  const rng = createRng(seed);
  for (let index = 0; index < cases; index += 1) {
    const values = generators.map((generator) => generator.draw(rng));
    try {
      predicate(...values);
    } catch (error) {
      const described = generators
        .map((generator, position) => `${generator.name} = ${JSON.stringify(values[position])}`)
        .join('\n  ');
      const failure = new Error(
        `${label}\n`
          + `  property failed at case ${index} of ${cases} (seed ${seed})\n`
          + `  drawn values:\n  ${described}\n`
          + `  cause: ${error && error.message ? error.message : String(error)}\n`
          + `  reproduce with: forAll(${JSON.stringify(label)}, { seed: ${seed}, cases: ${cases} }, ...)`,
      );
      failure.cause = error;
      throw failure;
    }
  }
  return cases;
}

export default { forAll, gen, createRng, shuffle };
