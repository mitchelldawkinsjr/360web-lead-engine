# Engagement notifications and follow-up contract

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §8 records how each
open point is decided. Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

This contract freezes the fourth M3 bullet: **when qualifying
engagement notifies the operator through n8n, how notifications are
deduplicated and rate-limited so one busy evening cannot bury the
operator, how qualifying activity orders the follow-up queue, and what
it takes for the system to offer a manual follow-up draft — which
informs a human and sends nothing.** The milestone's own words map to
the sections: notifications via n8n for meaningful engagement and
explicit intent (§1, §6), dashboard prioritization (§4), manual
follow-up drafts (§5), rate limit and dedupe notifications (§3).

It answers the deferral the preview activity events contract recorded
when it froze which event types *qualify* and handed "notifications via
n8n, rate limits, notification dedupe, prioritization, follow-up
drafts" to this workstream: its §1 Notifies column is the input this
contract consumes, its §6 `notify-operator` and `prioritize-queue`
derivations are the two channels this contract fills, and its §7
boundary table named every topic below as this contract's
([preview activity events](PREVIEW-ACTIVITY-EVENTS.md)).

The boundaries already frozen elsewhere are **not restated** here:

- **what qualifies, and never-identity** —
  [preview activity events](PREVIEW-ACTIVITY-EVENTS.md): the
  qualifying set is its Notifies column verbatim, imported by the rules
  module, never restated; `raw_visit` notifies nothing (a scanner-like
  GET does not trigger hot-lead status), and no event ever confirms
  identity — a notification tells a human that a business showed
  interest, never who held the link.
- **the read model** — [lead query and operator
  views](LEAD-QUERY-AND-OPERATOR-VIEWS.md): queues, sorts and the
  two-score payload are frozen there; this contract freezes the
  ordering semantics qualifying events drive (§4), and any new column,
  sort or queue view that exposes the tier remains that contract's
  additive change, exactly as its §1 `engagement_score` reservation
  already provides.
- **suppression** — [public contact verification and
  suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md) and the
  [lead store](LEAD-STORE-AND-LIFECYCLE.md): no notification may edit,
  bypass or weaken a suppression row; every consumer re-reads the store
  (§5 refuses at the draft boundary; the lead query contract already
  excludes suppressed keys from queues).
- **the outreach lifecycle and G4** —
  [lifecycle §3](../architecture/LIFECYCLE-AND-REVIEW-GATES.md): no
  notification sends, drafts, approves or delivers anything; a
  follow-up draft enters the frozen outreach path, and a human remains
  the only sender there is
  ([ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md)).
- **draft wording and compliance** — the outreach-preparation
  workstream (the milestone's Gmail-drafts bullet): accurate
  sender/subject, the valid business postal address, the opt-out
  footer, and the preserved manually approved Gmail drafts are that
  bullet's freeze; this contract adds no second send path and no
  wording of its own.
- **claim mechanics** — [site bundle and claim
  handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) and [artifact and claim
  records](ARTIFACT-AND-CLAIM-RECORDS.md): the claim flow owns its own
  records; this contract only consumes the two events that flow
  projects from them.

The frozen fixture
[`tests/fixtures/events/notifications.json`](../../tests/fixtures/events/notifications.json)
is rehearsed offline by `node tests/notifications-check.mjs` against
the rules in
[`src/notifications/notification-rules.mjs`](../../src/notifications/notification-rules.mjs).
The check cross-reads the preview activity contract's frozen fixture —
every candidate notification in the rehearsal is that fixture's own
frozen events, so this contract cannot drift from the one it sits on —
and the lead query fixture's frozen suppression row for the opt-out
case, so §5's refusal is rehearsed against a real do-not-contact key.
Replaying the frozen stream must reproduce every expected notification
and drop exactly, and replaying it again over the first pass's records
must dedupe every trigger — twice identically. A green rehearsal says
nothing about a live n8n instance, a delivered alert, a real operator,
or a live delivery queue; per-deploy evidence is G7's job.

## 1. What notifies

| Category | Types | Why it notifies |
|---|---|---|
| meaningful engagement | `likely_human_interaction`, `return_visit`, `pricing_view` | machine-classified from the origin log — the shapes a scanner does not bother to fake |
| explicit intent | `assistance_request`, `consultation_request` | a human operator logged an inbound ask — the strongest signal this system records, and still not identity |
| claim | `claim_started`, `claim_completed` | the owner acted on the concept through the claim flow's own records |

- The set is closed and **derived, not restated**: the rules module
  computes it as the activity contract's vocabulary minus its
  non-notifying types, so if that vocabulary moves, this contract's
  check fails until it is re-frozen. `raw_visit` notifies nothing.
- The pacing split §3 depends on: origin-log qualifying types are
  *machine-producible* — a link scanner or a burst of sessions can
  manufacture many in minutes — so the cooldown governs them;
  operator-recorded and claim-flow types are *paced by a human hand or
  the owner's own claim action*, so each one is unique information the
  cooldown never absorbs (their triggers still dedupe, §3).

## 2. The notification record

Every notification is a durable, append-only, workspace-scoped record
whose status is final the moment it is decided — pacing delays a
handoff (§3), it never edits a record.

| Field | Rule |
|---|---|
| `schema_version` / `kind` | `1` / `engagement-notification-record` |
| `notification_id` | SHA-256 over the natural key — the workspace, the lead, the trigger event's id — so one qualifying event yields exactly one notification by construction and an identical replay redelivers nothing |
| `workspace_id` / `lead_ref` | inherits the trigger event's scope; a record never crosses workspaces |
| `trigger_event_id` / `trigger_event_type` | the qualifying event, by reference — the event's own context (token hash, path, channel kind, claim ref) stays on the event record and never rides the notification |
| `decided_at` | the trigger event's `occurred_at` — replay-stable, never a wall clock |
| `status` | `notified` / `absorbed` (§3) |

- **Never carried, refused as `notification_record_overprivileged`:**
  contact channels, message bodies, preview tokens or preview URLs,
  business display names, operator identities, event context fields.
  The notification points the operator at the dashboard; it is not
  itself a copy of the lead. The teeth are the allowlist, not a
  denylist that could forget a field.
- A record whose `notification_id` does not recompute from its own
  key, whose trigger type is not qualifying, or whose status is
  outside the frozen vocabulary refuses `notification_record_malformed`.

## 3. Rate limits and dedupe

The decision, per candidate in `occurred_at` order; the first verdict
wins:

| # | Verdict | Rule |
|---|---|---|
| 1 | drop `not_qualifying` | the event type is not in §1 — `raw_visit` or a type no contract froze; no record exists |
| 2 | drop `deduped_trigger` | this event id already decided — a replayed, re-shipped or duplicated event is one notification's worth: repeat events dedupe here on top of the upstream event determinism |
| 3 | record `absorbed` | a machine-paced type while the lead holds a `notified` record inside the 60-minute cooldown — the event still annotates the timeline and raises the follow-up tier (§4); the operator is simply not pinged again |
| 4 | record `notified` | otherwise |

- **The cooldown tames machine-paced repetition only.** A
  human-paced type (§1's operator-recorded and claim types) always
  notifies: a phone call is not a burst, and no scanner can log one.
  An uncontracted rate limit that silenced a consultation request to
  protect an inbox would be this contract's worst possible trade.
- **Workspace delivery pacing:** `notified` records hand off to n8n
  FIFO by `decided_at`, spaced at least 6 minutes apart per workspace —
  at most 10 per rolling hour by construction. Overflow waits in
  order; pacing never drops, reorders, or demotes a record to
  `absorbed`, and it never edits one — the record was decided when the
  event arrived; only the handoff waits.
- The freeze is honest about its limits: an offline rehearsal paces a
  frozen list. A live queue's behavior under load is per-deploy
  evidence (G7), not this contract's claim.

## 4. Dashboard prioritization — the follow-up ordering

The activity contract froze `prioritize-queue` as one of the three
things an event may drive. This contract freezes what it orders:

| Tier | Set by |
|---|---|
| `claim` | any `claim_started` / `claim_completed` event |
| `explicit-intent` | any `assistance_request` / `consultation_request` event |
| `pricing-interest` | any `pricing_view` / `likely_human_interaction` event |
| `returning` | `return_visit` events only |
| `none` | no qualifying events — raw visits order nothing |

- Monotonic and read-time derived, never stored: the strongest
  qualifying event sets the tier, and a later weaker event never
  lowers it. Recompute, don't persist.
- **A tier orders operator attention, never gates work** — the lead
  query contract's own invariant, restated as binding here: no tier
  moves a lead's state, flips a verification, changes outreach
  eligibility, or edits suppression.
- A raw visit orders nothing. A scanner-like GET does not trigger
  hot-lead status — the milestone's acceptance line, held three times
  in this contract: the §3 drop, this `none` tier, and §5's refusal.
- Suppression outranks every tier: a suppressed key is never
  prioritized into follow-up work. The lead query contract's queue
  exclusion stands, and §5's refusal is the same rule at the draft
  boundary.
- The exposure — any dashboard column, sort, or queue view over this
  tier — is the lead query contract's additive change, exactly as its
  §1 reserved `engagement_score`; this contract freezes what the tier
  *means*, not how the dashboard renders it.

## 5. Manual follow-up drafts

The lifecycle froze "Follow-up: only after qualifying engagement;
honor opt-out immediately"
([lifecycle §3](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)). This
contract freezes what that line means operationally:

| Rule | Enforcement |
|---|---|
| eligibility | a follow-up draft may be offered only for a lead with ≥ 1 qualifying event — `notified` or `absorbed`, because an absorbed event still happened — otherwise refusal `follow_up_not_qualifying`; raw visits qualify nothing |
| suppression first, fail-closed | any suppression row for the key refuses `suppressed_no_follow_up` before any engagement judgment runs — opt-out blocks follow-up whatever the activity showed |
| prepared, never sent | a notification's deep link (§6) may carry a follow-up draft offer; preparing one enters the outreach lifecycle's own path — recipient from verified channels, suppression re-checked at preparation and again at G4, a human reads it, a human sends it manually, one draft per manual execution, no automated bulk send in MVP |
| not identity | a draft offer is work-ordering, never a recipient verdict: the operator confirms who to contact through the store's verified channels, which a link visit never did and never will confirm |

- What the draft *says* — accurate sender and subject, the valid
  business postal address, the opt-out footer, the preserved manually
  approved Gmail drafts — is the outreach-preparation workstream's
  freeze. This contract adds no second send path, no wording, and no
  compliance claims of its own.

## 6. The n8n handoff

- Each `notified` record hands off to n8n — the V1 pattern: n8n stays
  the automation surface. The handoff is path-versioned HTTP,
  authenticated per workspace, the token stored as an n8n Header Auth
  credential and never in workflow JSON, fixtures or docs — the
  [n8n ingestion contract](N8N-INGESTION-AND-CUTOVER.md)'s §1 shape,
  restated as binding for this endpoint.
- The payload is a derived projection composed at handoff time, and
  its allowlist is the whole of it: the notification record's fields,
  plus the display row (`business_name`, `city` — public business
  facts the operator's dashboard already shows), plus one deep link —
  the authenticated origin's lead view,
  `https://<admin origin>/w/{workspace_id}/leads/{lead_id}/follow-up`.
- **No recipient field exists, by contract.** The workflow resolves
  the workspace's operator channel from its own configuration; a
  payload that carries any recipient-shaped field (`to`, `cc`,
  `contact_email`, `phone`) or any preview token or preview URL
  refuses `handoff_overprivileged`, and a deep link off the
  authenticated origin refuses `handoff_wrong_origin`. A notification
  structurally cannot address a prospect — the teeth make the unsafe
  payload impossible to build, not merely discouraged.
- Idempotent end to end: the handoff carries `notification_id`;
  redelivery of the same id is deduped by the receiving workflow, so a
  retrying queue cannot double-ping the operator.
- n8n is a notifier, never a sender: a node that would deliver to a
  prospect contact address is out of contract and out of the
  non-negotiables ([AGENTS.md](../../AGENTS.md)).
- No new workflow graph lands here: `workflows/` stays the preserved
  V1 exports ([V1 baseline
  inventory](V1-BASELINE-INVENTORY.md)); the notification workflow
  graph is platform work once this contract is signed off (open point
  2).

## 7. What this contract does not define

| Topic | Owned by |
|---|---|
| Event records, qualifying semantics, never-identity | [preview activity events](PREVIEW-ACTIVITY-EVENTS.md) |
| Queues, sorts, the two-score payload, any exposure of the tier or of `engagement_score` | [lead query and operator views](LEAD-QUERY-AND-OPERATOR-VIEWS.md) (additive, its own change) |
| Suppression rows, opt-out ingestion | [public contact verification](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md), [lead store](LEAD-STORE-AND-LIFECYCLE.md) |
| Draft wording, compliance, G4, the manual send | [lifecycle §3](../architecture/LIFECYCLE-AND-REVIEW-GATES.md) and the outreach-preparation workstream |
| Claim mechanics | [site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md), [artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md) |
| The live n8n workflow graph, operator channel configuration | platform workstream, after G1 |
| Where notification records persist | platform workstream; open point 4 |

## 8. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. **The frozen dials** — 60-minute lead cooldown, 10-per-hour
   workspace pacing (6-minute spacing). Right numbers, and should any
   be per-workspace configuration at the platform layer?
2. **The operator channel** — email, push, chat — is per-workspace
   workflow configuration, not contract data; who owns the graph once
   this is signed off, and does it stay one graph or per-channel ones?
3. **The human-paced exemption** — operator-recorded and claim events
   bypass the cooldown today; should claim events, at least, keep the
   exemption?
4. **Where notification records persist** — the D1 mirror (platform
   workstream) or an R2 prefix, mirroring the activity contract's open
   point 6.
5. **The deep-link path shape** — `/w/{workspace_id}/leads/{lead_id}/follow-up`
   — right shape, and who freezes the admin origin per deploy?
6. **A digest option** — absorbed events could roll into a periodic
   per-lead summary notification; deliberately not in v1.
7. **Delivery receipts** — n8n's delivery confirmation is not frozen
   here; additive if a live pipeline needs it.

## 9. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/notifications-check.mjs`. A fixture change fails the check
  until the pin is updated deliberately (AGENTS.md freeze policy; never
  re-freeze to make an unexplained failure green — include the full
  fixture diff in the pull request).
- The fixture is fictional. The workspace, lead and candidate events
  are the preview activity contract's own frozen fixture, loaded by
  the check rather than restated here; the suppression row is the lead
  query fixture's own frozen opt-out row, and the case rehearsing a
  qualifying event against it is clearly marked `hypothetical` — the
  event is scenario data; the fail-closed refusal is the rehearsal.
  Pacing-table records are hypothetical scenario data on clearly
  fictional leads.
- The check requires every frozen drop reason, refusal code, status,
  tier and qualifying type to be rehearsed, so no dead vocabulary can
  accrete; it replays the frozen stream twice and requires
  byte-identical output, then replays it again over the first pass's
  records and requires every trigger to dedupe.
- Wiring the check into the CI job list is a change to
  `.github/workflows/validate.yml` and the AGENTS.md commands list,
  landed with this contract.

## References

- [Preview activity events](PREVIEW-ACTIVITY-EVENTS.md) — its §1
  Notifies column is the qualifying set this contract consumes; its §6
  derivations are the channels this contract fills; its §7 deferral is
  answered here
- [Lead query and operator views](LEAD-QUERY-AND-OPERATOR-VIEWS.md) —
  its §1 two-score reservation and §3 queue rules this contract's §4
  orders additively, never over
- [Public contact verification and suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)
  — the opt-out this contract refuses follow-up on
- [n8n ingestion and cutover](N8N-INGESTION-AND-CUTOVER.md) — the
  authenticated per-workspace endpoint pattern the handoff reuses
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 reviews this contract; its §3 follow-up line this contract
  freezes operationally; G4 stays the only path to outreach; G7
  evidences the live pipeline
- [ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md) —
  why engagement informs humans instead of sending things
- [V2 architecture](../architecture/V2-ARCHITECTURE.md) — the
  `engagement_event` row whose downstream consumer this contract
  freezes
- [AGENTS.md](../../AGENTS.md) — non-negotiables: fictional fixtures
  only, never contact, never send
