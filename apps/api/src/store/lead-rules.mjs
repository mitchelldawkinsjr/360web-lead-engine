import fs from 'node:fs';

// The server re-derives normalize/qualify from the same frozen V1 file the
// workflows embed (ingestion contract §1), loaded the way tests/check.mjs
// loads it. DateImpl lets tests replay under a frozen clock.

const SOURCE = fs.readFileSync(new URL('../../../../src/lead-rules.js', import.meta.url), 'utf8');

export function loadLeadRules(DateImpl = Date) {
  return new Function('Date', `${SOURCE}\n;return { normalize, qualify };`)(DateImpl);
}
