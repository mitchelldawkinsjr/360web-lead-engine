import { resolveHunk, resolveMarked } from '../scripts/resolve-index-conflicts.mjs';

const fail = (message) => {
  console.error('FAIL: ' + message);
  process.exit(1);
};

const marked = (ours, theirs) => `<<<<<<< HEAD\n${ours}\n=======\n${theirs}\n>>>>>>> origin/main\n`;

const yaml = resolveMarked(marked(
  '      - run: node tests/public-contact-check.mjs',
  '      - run: node tests/lead-store-check.mjs',
));
if (yaml.unresolved !== 0 || yaml.text.includes('<<<<<<<')) fail('yaml hunk stayed marked');
if (!yaml.text.includes('lead-store-check.mjs') || !yaml.text.includes('public-contact-check.mjs')) {
  fail('yaml dropped a check: ' + yaml.text);
}

const bullets = resolveMarked(marked(
  '- [Public contact](PUBLIC-CONTACT.md)\n  kept',
  '- [Lead store](LEAD-STORE.md)\n  kept',
));
if (bullets.unresolved !== 0) fail('bullets unresolved');
if (!bullets.text.includes('PUBLIC-CONTACT.md') || !bullets.text.includes('LEAD-STORE.md')) {
  fail('bullets dropped a contract');
}

const readmeOurs = 'Run `node tests/check.mjs`, `node tests/mock-adapter-check.mjs` and `node tests/public-contact-check.mjs`. Workflows are inactive by default. Tests cover the frozen claim-bundle fixture (see the [artifact and claim records contract](docs/contracts/ARTIFACT-AND-CLAIM-RECORDS.md), which the offline mock L&O adapter exercises end to end), and the frozen contact-boundary fixture (see the [public contact verification and suppression contract](docs/contracts/PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)), not actual n8n import, live credentials, or a live Launch & Own exchange.';
const readmeTheirs = 'Run `node tests/check.mjs`, `node tests/mock-adapter-check.mjs` and `node tests/lead-store-check.mjs`. Workflows are inactive by default. Tests cover the frozen claim-bundle fixture (see the [artifact and claim records contract](docs/contracts/ARTIFACT-AND-CLAIM-RECORDS.md), which the offline mock L&O adapter exercises end to end), and the frozen lead-store fixture (see the [lead store and lifecycle contract](docs/contracts/LEAD-STORE-AND-LIFECYCLE.md), rehearsed offline against SQLite) — not actual n8n import, live credentials, live D1, or a live Launch & Own exchange.';
const readme = resolveHunk(readmeOurs, readmeTheirs);
if (!readme || readme.includes('<<<<<<<')) fail('readme prose unresolved');
for (const needle of [
  'lead-store-check.mjs',
  'public-contact-check.mjs',
  'LEAD-STORE-AND-LIFECYCLE.md',
  'PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md',
  'live D1',
]) {
  if (!readme.includes(needle)) fail('readme dropped ' + needle);
}
if (readme.split('claim-bundle fixture').length !== 2) fail('readme duplicated the claim-bundle clause');

const docsOurs = '- [Contracts](contracts/README.md) | The frozen V1 baseline — the provider-independent artifact and claim records with the launch-provider adapter port and mock L&O adapter — and the public contact verification and suppression boundary with its preserved V1 verification and opt-out checks |';
const docsTheirs = '- [Contracts](contracts/README.md) | The frozen V1 baseline — the provider-independent artifact and claim records with the launch-provider adapter port and mock L&O adapter — and the workspace-scoped lead store and lifecycle contract with its frozen D1 fixture |';
const docs = resolveHunk(docsOurs, docsTheirs);
if (!docs || !docs.includes('lead store and lifecycle') || !docs.includes('public contact verification')) {
  fail('docs row dropped a clause: ' + docs);
}

const table = resolveHunk(
  '| [Contracts](contracts/README.md) | The frozen V1 baseline — the provider-independent artifact and claim records with the launch-provider adapter port and mock L&O adapter — and the n8n ingestion and cutover contract with its idempotent decision table |',
  '- [Contracts](contracts/README.md) | The frozen V1 baseline — the provider-independent artifact and claim records with the launch-provider adapter port and mock L&O adapter — and the workspace-scoped lead store and lifecycle contract with its frozen D1 fixture |',
);
if (!table || !table.startsWith('| ') || !table.includes('n8n ingestion') || !table.includes('lead store')) {
  fail('table row dropped a clause: ' + table);
}

const real = resolveMarked(marked('Delete the suppression table.', 'Rename the suppression table to opt_outs.'));
if (real.unresolved !== 1 || !real.text.includes('<<<<<<<')) fail('real conflict was auto-resolved');

console.log('PASS: additive index conflicts union both sides; other conflicts stay marked');
