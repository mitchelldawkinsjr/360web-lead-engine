// Offline check for 01-discovery's Google Places nodes (docs/contracts/PLACES-DISCOVERY.md):
// the daily/monthly request cap, query rotation, place-id dedupe and the discovery priority.
import fs from 'node:fs';
import assert from 'node:assert/strict';

const w = JSON.parse(fs.readFileSync(new URL('../workflows/01-discovery.json', import.meta.url)));
const node = (name) => w.nodes.find((n) => n.name === name);
assert(!JSON.stringify(w).toLowerCase().includes('tavily'), 'Tavily removed from discovery');

const http = node('Places text search').parameters;
assert.equal(http.url, 'https://places.googleapis.com/v1/places:searchText');
assert.equal(http.genericAuthType, 'httpHeaderAuth', 'API key comes from a Header Auth credential');
const mask = http.headerParameters.parameters.find((p) => p.name === 'X-Goog-FieldMask').value;
assert.equal(mask, 'places.id,places.displayName,places.formattedAddress,places.types,places.nationalPhoneNumber,places.websiteUri,places.userRatingCount');
assert(!/AIza[0-9A-Za-z_-]{20,}/.test(JSON.stringify(w)), 'no API key in workflow JSON');

const cap = new Function('$getWorkflowStaticData', '$execution', node('Places cap and queries').parameters.jsCode);
const run = (state, mode = 'production') => cap(() => state, { mode });
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Detroit' });

const s = {};
const first = run(s);
assert.equal(first.length, 30, 'daily cap is 30');
assert.match(first[0].json.textQuery, /^.+ in .+, MI$/);
assert.equal(new Set(first.map((i) => i.json.textQuery)).size, 30, 'no repeated query in a day');
assert.equal(run(s).length, 0, 'second run the same day makes no request');
assert.equal(s.places_month_count, 30);

const late = { places_day: '2000-01-01', places_day_count: 30, places_month: today.slice(0, 7), places_month_count: 890, places_cursor: 7 };
assert.equal(run(late).length, 10, 'monthly cap of 900 limits the day');
assert.equal(run({ ...late, places_month_count: 900 }).length, 0, 'monthly cap reached: stop for the month');
assert.equal(run({ places_month: '2000-01', places_month_count: 900 }).length, 30, 'new month resets the counter');
assert.equal(run({}, 'manual').length, 3, 'manual runs are capped at 3');

const norm = new Function('$input', node('Normalize and score places').parameters.jsCode);
const places = [
  { id: 'A1', displayName: { text: 'No Site Lawn' }, formattedAddress: '1 Main St, Caledonia, MI', types: ['landscaper'], nationalPhoneNumber: '(616) 555-0100', userRatingCount: 12 },
  { id: 'B2', displayName: { text: 'FB Bakery' }, websiteUri: 'https://www.facebook.com/fbbakery', userRatingCount: 3 },
  { id: 'C3', displayName: { text: '=Has Site' }, websiteUri: 'https://hassite.example.invalid/', userRatingCount: 50 },
  { id: 'A1', displayName: { text: 'No Site Lawn duplicate' } },
  { id: 'bad id', displayName: { text: 'Bad' } },
];
const rows = norm({ all: () => [{ json: { textQuery: 'lawn care in Caledonia, MI', places } }] }).map((r) => r.json);
assert.deepEqual(rows.map((r) => r.source_id), ['places:A1', 'places:B2', 'places:C3'], 'dedupe by place id, bad ids dropped');
assert.deepEqual(rows.map((r) => r.discovery_score), [100, 75, 0], 'no site > Facebook-only > real site');
assert.deepEqual(rows.map((r) => r.website_kind), ['none', 'facebook_only', 'website']);
assert.equal(rows[0].has_website, 'no');
assert.equal(rows[2].title, "'=Has Site", 'sheet-unsafe text is escaped');
const columns = fs.readFileSync(new URL('../templates/sources.csv', import.meta.url), 'utf8').trim().split(',');
assert.deepEqual(Object.keys(rows[0]), columns, 'row keys match templates/sources.csv');
assert.deepEqual(node('Upsert Sources').parameters.columns.schema.map((c) => c.id), columns, 'upsert schema matches templates/sources.csv');

console.log('PASS: Places discovery cap, rotation, dedupe, scoring, no keys');
