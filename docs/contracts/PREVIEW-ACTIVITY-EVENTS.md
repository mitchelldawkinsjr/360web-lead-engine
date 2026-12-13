# Preview activity events contract

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §8 records how each
open point is decided. Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

This contract freezes the third M3 bullet: **what counts as prospect
activity on a preview link, what a single activity event may contain,
how scanners and retries are filtered away, what the visitor is told —
and the line no consumer may cross: a link visit is never confirmed
identity.** The vocabulary is the milestone's own — raw visit
(unverified), likely human interaction, return visit, pricing view,
assistance request, consultation request, claim started/completed —
and it is closed: no consumer can invent a `hot_lead` type the
contract never froze.

It is the workstream the preview links contract named when it deferred
"engagement events, bot filtering, and 'a visit is never confirmed
identity'" (its §4 and §5: the refusal code lives only in the origin's
internal log, and classifying that log is the events workstream's),
the origin separation contract named when it froze "each origin's
request log is the only signal a visit produces" (its §2 and §6), and
the lead query contract named when it reserved `engagement_score:
null` "until the engagement contract" — this contract owns what
*qualifying human activity* means; the additive read-model change
that exposes the measure stays the lead query contract's.

The boundaries already frozen elsewhere are **not restated** here:

- **the link lifecycle and the one safe failure** —
  [preview links and safety](PREVIEW-LINKS-AND-SAFETY.md): a request
  that fails resolution is never activity (§3 below), and every
  refusal answers indistinguishably, so a 404 carries no signal to
  classify.
- **the origin, the sandbox, the projection** —
  [origin separation and serve sandbox](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md):
  the request log this contract classifies lives on the untrusted
  origin, which holds no contact data, sets no cookie, and serves
  static bytes only; classification runs on the control plane (§3),
  so the origin itself stays zero-logic.
- **claim mechanics** — [site bundle and claim
  handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) and [artifact and claim
  records](ARTIFACT-AND-CLAIM-RECORDS.md): those contracts own the
  claim flow and already log `claim_consumed` as an engagement
  security event; this contract freezes only the two event records
  projected from the claim's own state instants.
- **suppression** — [public contact verification and
  suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md) and the
  [lead store](LEAD-STORE-AND-LIFECYCLE.md): no event carries a
  suppression fact and no event may change one; consumers read the
  store, as every other consumer does.
- **notifications, prioritization, follow-up drafts** — the M3
  notification workstream: this contract freezes which event types
  *qualify* (§1) and the invariant that a raw visit never does (§6);
  rate limits and notification dedupe are that workstream's.
- **what the outreach email says, and G4** —
  [lifecycle §3](../architecture/LIFECYCLE-AND-REVIEW-GATES.md): no
  event sends anything; a notification informs a human, who remains
  the only sender there is.

The frozen fixture
[`tests/fixtures/events/preview-activity.json`](../../tests/fixtures/events/preview-activity.json)
is rehearsed offline by `node tests/preview-activity-check.mjs` against
the rules in
[`src/events/preview-activity-rules.mjs`](../../src/events/preview-activity-rules.mjs).
The check cross-reads the storage contract's frozen versions
([`tests/fixtures/artifacts/`](../../tests/fixtures/artifacts/)) for
the manifest paths a serve may carry, and the preview links contract's
frozen link log
([`tests/fixtures/preview/preview-links.json`](../../tests/fixtures/preview/preview-links.json))
for the link that is visited and the expired link that refuses — so
this contract cannot drift from the two it sits on. Replaying the
frozen request log must reproduce every expected event and drop
exactly, twice identically. A green rehearsal says nothing about a
live preview origin, a real prospect, a sent link, or a live classifier
pipeline; per-deploy evidence is G7's job — and a green run confirms
no identity, because no link visit ever does (§6).

## 1. The event vocabulary

| Type | Source | Fires when | Notifies |
|---|---|---|---|
| `raw_visit` | origin-log | the first kept serve of a session — a resolved GET that actually served bytes. Unverified by name: a fetch no human made can produce it | never |
| `likely_human_interaction` | origin-log | a session completes one of two frozen shapes (§3): the **read shape** — a second distinct page at reading pace — or the **render shape** — the entry page followed by asset fetches a link scanner never makes | yes |
| `return_visit` | origin-log | any session after the first on the same link, carrying its ordinal (`visit_number` ≥ 2) | yes |
| `pricing_view` | origin-log | a kept serve of a pricing-classified page (§4), one per path per session | yes |
| `assistance_request` | operator-recorded | a human operator logs an inbound reply or call where the owner asks for help with the concept or the claim | yes |
| `consultation_request` | operator-recorded | a human operator logs an inbound ask to talk services or pricing | yes |
| `claim_started` / `claim_completed` | claim-flow | projected from the claim records the handoff and claim-records contracts own — one event at each recorded state instant | yes |

- The vocabulary is closed: a record whose `event_type` is not one of
  these eight refuses `event_record_malformed`. The word *likely* in
  `likely_human_interaction` is load-bearing — the shapes in §3 are
  what casual scanners do not bother to fake, not proof a person
  acted; §6 is what keeps that honest.
- `raw_visit` never notifies, on the milestone's own acceptance line:
  **a scanner-like GET does not trigger hot-lead status.** The email
  security gateway that re-fetches every link before any human opens
  it, the chat client previewing a pasted URL, the link checker — all
  are dropped or, at worst, produce one unverified raw visit that
  qualifies nothing.
- Operator-recorded events are *explicit intent* — the strongest
  signal this system records, and still not identity: a reply arrives
  from a channel, and a human operator judged it worth logging; that
  is evidence about the business's interest, not verification of who
  holds the link.

## 2. The event record — the minimize-data freeze

Every event is a durable, append-only, workspace-scoped record: a
correction is a new record, never an edit.

| Field | Rule |
|---|---|
| `schema_version` / `kind` | `1` / `engagement-event-record` |
| `event_id` | SHA-256 over the natural key — the workspace, the lead, the type, the instant, and the type's context fields — so an identical replay produces byte-identical records and ingestion dedupes by construction |
| `workspace_id` / `lead_ref` | the prospect; the record never crosses workspaces |
| `event_type` / `source` | from §1; the source is fixed per type and a mismatch refuses |
| `occurred_at` | a valid instant |

Per-type context — **and nothing else is carried, ever**:

| Type | Context fields |
|---|---|
| `raw_visit`, `likely_human_interaction` | `token_sha256` |
| `return_visit` | `token_sha256`, `visit_number` (≥ 2) |
| `pricing_view` | `token_sha256`, `path` |
| `assistance_request`, `consultation_request` | `channel_kind` (`email-reply` \| `phone-call` \| `other`), `recorded_by` (the operator's identity) |
| `claim_started`, `claim_completed` | `claim_ref` (a cross-reference to the claim contract's own record) |

- **Never carried, refused as `event_record_overprivileged` by absence
  from the allowlist:** ip address, user agent, referrer, cookie or
  session ids, contact channels, message bodies, location, device or
  browser fragments. The teeth are the allowlist, not a denylist that
  could forget a field.
- An operator-recorded event carries the *channel kind*, never the
  message or the address — the underlying communication stays in the
  outreach and communication records the operator already keeps, under
  the public contact contract's own rules.
- A record whose `event_id` does not recompute from its own fields
  refuses `event_record_malformed`: replays are idempotent and
  tampering is detectable.

## 3. From request log to events

The only signal a visit produces is the untrusted origin's request log
([origin separation §2](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)). That
log ships **out-of-band** to the control plane, where classification
runs — the origin itself stays static, cookie-free and zero-logic, its
§2 capabilities untouched; the transport is open point 3. The log's own
minimization is bounded: it holds what a request carries — instant,
method, token, path, status, declared user agent — and the user agent
is **read by the filter and never persisted into any event**; log
retention is bounded (open point 2).

Classification is pure and replayable. Per request, in this order; the
first drop wins, and a dropped request never becomes an event:

| Drop | Rule |
|---|---|
| `not_activity` | anything but a GET that actually served: a resolution refusal answers the one safe failure and carries no signal; a HEAD serves headers, not a visit |
| `filtered_bot` | a declared robot — the frozen starter denylist: crawlers, email security gateways, link checkers, chat-client link previewers, command-line fetchers. The declared user agent filters *declarations*; it proves nothing about the rest |
| `filtered_burst` | a fetch inside 2s of the token's previous activity: prefetch, enumeration, connection retries |
| `deduped_retry` | the same path re-served within 60s: a refresh, a reconnect, a double-click — one event's worth |

Then the session rules, over the kept serves:

| Number | Value | Why |
|---|---|---|
| Session window | 30 minutes | a kept serve after it opens a new session: the first emits `raw_visit`, every later one `return_visit` with its ordinal |
| Read pace | 5s between distinct pages | the read shape: a human reads between clicks; a scanner does not |
| Burst window | 2s | the render shape's evidence window, and the burst filter's |
| Render shape | ≥ 2 distinct asset fetches within 2s of a page serve | a real browser renders the page it fetched; link scanners stop at one file |

Two frozen shapes make a session *likely human* — the read shape (a
second distinct page at reading pace) or the render shape (a rendered
entry page). Both fire at most once per session. **A dropped request is
never an event, but the classifier still reads the log shape it
belongs to**: the burst-dropped asset fetches are the render shape's
evidence. Determinism is the whole design: the same log, replayed,
yields the same events with the same `event_id`s — the milestone's
"repeat events dedupe" holds by construction, in the classifier and
again at ingestion.

## 4. Pricing views

A pricing view is a kept serve of a page whose path carries one of the
frozen tokens: `pricing`, `plans`, `quote`, `rates`. The page is the
prospect's own concept content, so the classification collects no new
datum — the request already happened, the event names what it reached.
The frozen fixture's site has one page, so the read shape and the
pricing classification are rehearsed on clearly marked hypothetical
paths — the same rehearsal discipline the preview links contract's own
fixture used for its impossible record — while every grounded serve
cross-reads the storage contract's frozen manifest.

## 5. The transparent activity notice

The preview page does not track silently, and it says so, on the page,
in text. Canonical bytes live in the rules module, injected by the
preview origin at serve time **right after the unofficial banner** —
never on the safe-failure page (nothing is being previewed, and every
failure stays indistinguishable), never stored under `files/` or inside
`bundle.zip`:

> **Activity notice.** Visits to this private link may be notified to
> 360Web Solutions so this concept can be followed up with the
> business. This page sets no cookies and uses no analytics, no
> tracking pixels, and no fingerprinting.

Rules, enforced offline over the composed page:

1. **Present, after the banner** (`activity_notice_missing`) — the
   banner stays the first content in `<body>` (the preview contract's
   own rule; its checks are untouched and its fixture pin stays
   valid).
2. **Visible** (`activity_notice_hidden`) — plain markup, no
   stylesheet needed to see it, nothing may hide it.
3. **Wording** (`activity_notice_wording`) — the frozen markers: *may
   be notified*, *no cookies*, *no tracking pixels*, *no
   fingerprinting*. An unmarked tracking regime fails loudly.
4. **Text-only** (`activity_notice_not_text`) — the notice is
   disclosure, not an outreach or tracking vector: no forms, links,
   images, or scripts ride it.

**The chrome amendment, recorded in both contracts:** the preview
links contract §5's chrome allowlist extends from "banner + meta +
headers" to **banner + activity notice + meta + headers** — the notice
is the one further text element that chrome carries, its canonical
bytes frozen here so the two contracts cannot drift. What the notice
claims must be *true*, so this contract's check scans the frozen serve
surfaces for the tracking-token denylist and composes the canonical
page from the preview contract's own wrap plus this notice, requiring
it to pass all three contracts' checks — this one's notice rules, the
preview contract's served-page rules, and the origin contract's
untrusted response policy. The structural half is already frozen
elsewhere: no cookies ([origin §5](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)),
`connect-src 'none'` kills every beacon
([origin §4](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)), no script rides
the chrome ([preview §5](PREVIEW-LINKS-AND-SAFETY.md)).

## 6. Never the confirmed identity

The freeze is structural, not advisory: the list of identity-
confirming event types is **empty by contract**, and populating it is
a contract change no workstream may make silently.

| Rule | Enforcement |
|---|---|
| no event type confirms identity | the empty `IDENTITY_CONFIRMING_TYPES` list; the offline check fails if it grows |
| an event may drive exactly three things | `annotate-timeline`, `prioritize-queue`, `notify-operator` — anything else refuses `visit_is_not_identity` |
| `raw_visit` notifies nothing | `notify-operator` on a raw visit refuses `event_not_qualifying`: a scanner-like GET does not trigger hot-lead status |
| verification is untouched | no event flips `operating_verified` or `contact_verified`; those states move only through their own contracts' human paths ([lead store](LEAD-STORE-AND-LIFECYCLE.md)) |
| outreach is untouched | no event sends, drafts, or approves anything; G4 remains the only path to a message ([lifecycle §3](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)) |
| suppression is untouched | no event suppresses or un-suppresses; an opt-out moves through the suppression contract's own ingestion, and every consumer re-reads the store |

The milestone's acceptance lines, mapped: **scanner-like GET → no
hot-lead status** (the §3 filters plus `raw_visit` never notifies);
**repeat events dedupe** (deterministic ids, §2/§3); **operator
notified on qualifying human engagement** (the §1 notifies column
feeds the notification workstream, which owns rate limits and
notification dedupe); **visit ≠ identity** (this section).

## 7. What this contract does not define

| Topic | Owned by |
|---|---|
| Link issuance, resolution, the one safe failure, refusal codes | [preview links and safety](PREVIEW-LINKS-AND-SAFETY.md) |
| Origin split, sandbox, CSP, projection, log transport and retention mechanics | [origin separation and serve sandbox](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md); open points 2–3 here |
| Claim flow, ticket exchange, claim wording | [site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md), [artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md), claims workstream (G5) |
| Suppression and opt-out handling | [public contact verification](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md), [lead store](LEAD-STORE-AND-LIFECYCLE.md) |
| Notifications via n8n, rate limits, notification dedupe, prioritization, follow-up drafts | M3 notification workstream |
| The `engagement_score` additive read-model change | [lead query and operator views](LEAD-QUERY-AND-OPERATOR-VIEWS.md) (its §1 reservation; additive, its own change) |
| Where event records persist | platform workstream; open point 6 |

## 8. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. **The frozen numbers** — 60s dedupe, 30-minute sessions, 5s read
   pace, 2s burst, 2-asset render. Right dials, and should any be
   per-workspace configuration at the platform layer?
2. **The bot denylist** — a starter list frozen here; who maintains
   it, and how does it stay a filter rather than a proof burden?
3. **Log transport and retention** — out-of-band shipping shape, and
   the retention bound for the origin's request log.
4. **Pricing tokens** — `pricing`, `plans`, `quote`, `rates` — the
   right set, and who extends it?
5. **Channel kinds** for operator-recorded events, and whether
   `recorded_by` should be an operator id rather than a display name.
6. **Where event records persist** — the D1 mirror (platform
   workstream) or an R2 prefix, mirroring the preview links
   contract's open point 5.
7. **The notice's final wording** — the owner's voice, alongside the
   preview contract's open point 1 (the banner's wording).
8. **Claim events' context** — `claim_ref` only today; should the
   claim's tier choice ever ride the event (today it stays in the
   claim records)?

## 9. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/preview-activity-check.mjs`. A fixture change fails the check
  until the pin is updated deliberately (AGENTS.md freeze policy; never
  re-freeze to make an unexplained failure green — include the full
  fixture diff in the pull request).
- The fixture is fictional. The workspace, lead, pinned version,
  visited link and expired link are the storage and preview contracts'
  own frozen fixtures (`mi:green ridge landscaping:cedar park`); user
  agents are rehearsal constants; the operator is a fictional human.
  Entries marked `hypothetical` carry paths the frozen manifest does
  not store, and the check refuses an unmarked entry whose path is
  not a manifest entry.
- The check requires every frozen drop reason, refusal code, and
  event type to be rehearsed, so no dead vocabulary can accrete; it
  replays the frozen log twice and requires byte-identical output; and
  it composes the canonical served page from the preview contract's
  own wrap plus this contract's notice, requiring the composition to
  pass all three contracts' checks and to carry no tracking token.
- Wiring the check into the CI job list is a change to
  `.github/workflows/validate.yml` and the AGENTS.md commands list,
  landed with this contract.

## References

- [Preview links and safety](PREVIEW-LINKS-AND-SAFETY.md) — its §4/§5
  deferral is answered here; the link whose log this contract
  classifies; the banner the notice follows
- [Origin separation and serve sandbox](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
  — the untrusted origin whose request log is the only signal; the
  sandbox that makes the notice's claims true
- [Lead query and operator views](LEAD-QUERY-AND-OPERATOR-VIEWS.md) —
  its §1 `engagement_score` reservation this contract's qualification
  feeds, additively
- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) —
  the claim flow whose state instants project into events
- [Artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md) — the
  claim records the claim events cross-reference
- [Public contact verification and suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)
  — the opt-out no event may touch
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 reviews this contract; G4 stays the only path to outreach; G7
  evidences the live pipeline
- [V2 architecture](../architecture/V2-ARCHITECTURE.md) — the
  `engagement_event` row this contract freezes: "classified human vs
  likely automated"
- [ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md) —
  why engagement informs humans instead of sending things
- [AGENTS.md](../../AGENTS.md) — non-negotiables: fictional fixtures
  only, never contact, never publish
