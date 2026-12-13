// Zero-dependency property-based testing harness (M1 acceptance, workstream AZ).
//
// This repository runs offline with no npm dependencies (AGENTS.md work loop
// is plain `node`), so this module is the repo's fast-check equivalent: a
// deterministic, seeded generator harness with many cases per property and
// a reproducible failing case (seed + case index + drawn values) in every
// failure message. Pure rules — qualification, scoring, parsing, validation —
// are proven with properties here instead of hand-picked examples.
//
// Usage:
//
//   import { forAll, gen } from '../../tests/helpers/property.mjs';
//   import assert from 'node:assert/strict';
//
//   forAll('AC-001: keys are stable under cosmetic noise',
//     { seed: 20261208, cases: 300 },
//     [gen.words(), gen.pick(SAMPLE_CITIES)],
//     (name, city) => {
//       assert.equal(keyOf({ business_name: name, city }), keyOf(cosmeticVariant));
//     });
//
// Every property runs from a fixed seed, so a failure on one machine fails
// on every machine, and the printed seed + case index reproduce the exact
// draw. Never re-seed a failing property to make it green: fix the rule or
// freeze the new expectation deliberately.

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

const PUNCTUATION_SEPARATORS = ['-', '_', '.', ',', '&', "'", '/', '  ', '\t'];

/**
 * A cosmetic variant of `base`: case flips, edge whitespace padding, and
 * existing single-space separators replaced by punctuation or doubled —
 * exactly the "spelling and punctuation differences" the contracts say the
 * provisional key survives (docs/contracts/N8N-INGESTION-AND-CUTOVER.md §3).
 * It never inserts a separator between letters of one word: that would
 * genuinely change the business ("harborlight" vs "harbor light"), and no
 * rule may paper over it.
 */
export function cosmeticVariantOf(base, rng) {
  let out = '';
  for (const ch of String(base)) {
    if (ch === ' ') {
      out += rng() < 0.4 ? ' ' : PUNCTUATION_SEPARATORS[Math.floor(rng() * PUNCTUATION_SEPARATORS.length)];
    } else {
      out += rng() < 0.5 ? ch.toLowerCase() : ch.toUpperCase();
    }
  }
  return ' '.repeat(Math.floor(rng() * 3)) + out + ' '.repeat(Math.floor(rng() * 3));
}

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Generators: plain objects `{ name, draw(rng) }`. `forAll` prints a
 * generator's name in a failure, so every generator is self-describing.
 */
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

  // null with probability `skip`, else draw from `generator`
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

  // Lowercase words joined by single spaces: the shape of a business name
  // or a multi-word allowlisted city.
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

  // A cosmetic (key-invariant) variant of a fixed string, drawn per case.
  cosmeticVariant: (base, name = 'cosmeticVariant') => ({
    name,
    draw: (rng) => cosmeticVariantOf(base, rng),
  }),

  // A syntactically valid URL on the fixture-only .invalid TLD
  // (RFC 2606): fictional, never resolvable, never contacted.
  url: (name = 'url') => ({
    name,
    draw: (rng) => {
      let host = '';
      const hostLength = 3 + Math.floor(rng() * 10);
      for (let i = 0; i < hostLength; i += 1) host += 'abcdefghijklmnopqrstuvwxyz'[Math.floor(rng() * 26)];
      let path = '';
      const pathLength = Math.floor(rng() * 8);
      for (let i = 0; i < pathLength; i += 1) path += 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(rng() * 36)];
      return `https://${host}.invalid/${path}`;
    },
  }),

  // A `YYYY-MM-DD` string drawn `offsetDays` from the reference instant.
  dateNear: (referenceMs, minOffsetDays, maxOffsetDays, name = `dateNear(${minOffsetDays}..${maxOffsetDays})`) => ({
    name,
    draw: (rng) => {
      const offset = minOffsetDays + Math.floor(rng() * (maxOffsetDays - minOffsetDays + 1));
      return isoDay(referenceMs + offset * 86400000);
    },
  }),

  // A guaranteed-nonexistent calendar date: February 30 never exists in any
  // year, so the day round-trip check in `normalize` always rejects it.
  nonexistentDate: (name = 'nonexistentDate') => ({
    name,
    draw: (rng) => {
      const year = 1900 + Math.floor(rng() * 200);
      return `${year}-02-30`;
    },
  }),

  // Wrong-format date strings: digits and dashes in shapes the frozen rule
  // must refuse (5-digit years, missing zero padding, dotted dates).
  malformedDate: (name = 'malformedDate') => ({
    name,
    draw: (rng) => {
      const digits = (count) => {
        let out = '';
        for (let i = 0; i < count; i += 1) out += String(Math.floor(rng() * 10));
        return out;
      };
      const shape = Math.floor(rng() * 3);
      if (shape === 0) return `${digits(5)}-${digits(2)}-${digits(2)}`;
      if (shape === 1) return `20${digits(2)}-${digits(1)}-${digits(1)}`;
      return `${digits(4)}.${digits(2)}.${digits(2)}`;
    },
  }),

  // An email-shaped string on the fictional .invalid TLD.
  email: (name = 'email') => ({
    name,
    draw: (rng) => {
      let local = '';
      const length = 3 + Math.floor(rng() * 10);
      for (let i = 0; i < length; i += 1) local += 'abcdefghijklmnopqrstuvwxyz'[Math.floor(rng() * 26)];
      let host = '';
      const hostLength = 3 + Math.floor(rng() * 8);
      for (let i = 0; i < hostLength; i += 1) host += 'abcdefghijklmnopqrstuvwxyz'[Math.floor(rng() * 26)];
      return `${local}@${host}.invalid`;
    },
  }),
};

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
        `${label}\n` +
          `  property failed at case ${index} of ${cases} (seed ${seed})\n` +
          `  drawn values:\n  ${described}\n` +
          `  cause: ${error && error.message ? error.message : String(error)}\n` +
          `  reproduce with: forAll(${JSON.stringify(label)}, { seed: ${seed}, cases: ${cases} }, ...)`,
      );
      failure.cause = error;
      throw failure;
    }
  }
  return cases;
}

export default { forAll, gen, createRng, cosmeticVariantOf };
