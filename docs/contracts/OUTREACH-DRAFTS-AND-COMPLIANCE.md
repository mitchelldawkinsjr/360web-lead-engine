# Outreach drafts and compliance contract

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §8 records how each
open point is decided. Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

This contract freezes the fifth M3 bullet: **what an outreach draft
may say and carry, that a manually approved Gmail draft is preserved
and never edited in place, that suppression is re-read on every
outreach and every follow-up — and again at G4 — and that no
automated bulk send exists in the MVP.** The milestone's own words map
to the sections: preserve manually approved Gmail drafts (§3),
suppression on every outreach/follow-up (§2, §4), accurate
sender/subject (§5), valid business postal address (§5), opt-out
(§5), applicable compliance (§5), no automated bulk send (§6).

It answers the deferral the notifications contract recorded when it
froze follow-up *eligibility* and handed the draft itself to this
workstream: "draft wording and compliance — the outreach-preparation
workstream (the milestone's Gmail-drafts bullet): accurate
sender/subject, the valid business postal address, the opt-out
footer, and the preserved manually approved Gmail drafts are that
bullet's freeze; this contract adds no second send path and no
wording of its own" ([notifications §5 and
§7](NOTIFICATIONS-AND-FOLLOW-UP.md)). It also freezes what the
lifecycle already required of preparation — "recipient is a publicly
advertised business channel; suppression clear; unsubscribe and
postal address present" — and what [ADR
0004](../adr/0004-human-review-gates-and-manual-outreach.md) already
required of G4: a human reviews recipient, subject, body, claims,
suppression, unsubscribe instructions, and postal address before
sending, and the system never sends.

The boundaries already frozen elsewhere are **not restated** here:

- **suppression rows** — [public contact verification and
  suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md) and the
  [lead store](LEAD-STORE-AND-LIFECYCLE.md): rows are re-read at
  every boundary below, never edited, never bypassed, and never
  deleted; `opted_out` and `suppressed` stay terminal.
- **follow-up eligibility** — [engagement notifications and
  follow-up](NOTIFICATIONS-AND-FOLLOW-UP.md) §5: a follow-up draft is
  *offered* only after qualifying engagement; this contract is the
  path such an offer enters, and it adds no second eligibility and no
  second send path.
- **site approval** — [generation approval](GENERATION-APPROVAL.md):
  G3 keeps rejected output un-contactable by construction; a draft
  presupposes a G3-approved artifact and re-judges nothing here.
- **preview links** — [preview links and
  safety](PREVIEW-LINKS-AND-SAFETY.md): a body may carry the
  prospect's own link as text; its issuance, expiry and revocation
  are that contract's, and a stale or revoked link fails safe under
  its resolution — no issuance rules are added here.
- **the manual send and the lead lifecycle** —
  [lifecycle §3](../architecture/LIFECYCLE-AND-REVIEW-GATES.md) and
  [ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md):
  no send path exists in this contract at all; a human remains the
  only sender there is, and `sent` lives on the lead lifecycle.
- **the read model** — [lead query and operator
  views](LEAD-QUERY-AND-OPERATOR-VIEWS.md): queues, sorts and detail
  views are frozen there.

The frozen fixture
[`tests/fixtures/outreach/outreach-drafts.json`](../../tests/fixtures/outreach/outreach-drafts.json)
is rehearsed offline by `node tests/outreach-check.mjs` against the
rules in
[`src/outreach/outreach-rules.mjs`](../../src/outreach/outreach-rules.mjs).
The fixture's draft story is the lead query fixture's **own** frozen
outreach story — harbor light roofing's approved draft
`fixture-draft-001`, its preparation and G4 audit instants, and its
`reply_opt_out` suppression row are cross-read from that seed, so this
contract cannot drift from the story it freezes — and the clean-lead
cases use that seed's own front porch bakery row. The preserved V1
teeth are asserted against the shipped
[`workflows/03-gmail-draft.json`](../../workflows/03-gmail-draft.json)
itself: the Gmail node stays `draft`/`create`, and the eligibility
code still carries the postal-placeholder refusal, the unsubscribe
line, the `example.*` channel refusal, the one-draft `slice(0,1)` and
the duplicate-draft guard. Replaying the fixture must reproduce every
expected verdict exactly, and every frozen refusal code, status and
deceptive subject prefix must be rehearsed. A green rehearsal says
nothing about a live Gmail account, a delivered draft, a real
operator, or a live store; per-deploy evidence is G7's job — and it
sends nothing.

## 1. The outreach draft record

Every draft is a durable, workspace-scoped, append-only record. The
draft is the message itself — unlike a notification, which points the
operator at a dashboard and therefore refuses contact channels and
bodies, an outreach draft exists to carry one recipient, one subject
and one body to G4, so those ride the record and nothing else does.

| Field | Rule |
|---|---|
| `schema_version` / `kind` | `1` / `outreach-draft-record` |
| `draft_id` | the external Gmail draft id, **recorded never computed** — V1 wrote Gmail's returned id back to the Leads row, and this contract keeps that shape |
| `workspace_id` / `lead_ref` | scoped; a record never crosses workspaces |
| `recipient_email` | the ONE verified public channel — one recipient by construction; no `cc`, no `bcc`, no second channel exists in the vocabulary |
| `subject` / `body` | the wording G4 reads; the compliance rules of §5 |
| `sender_business` | the sender's own business identity — never the recipient's |
| `status` | `prepared` / `approved` / `superseded` |
| `prepared_at` | the preparation instant, replay-stable, never a wall clock |
| `approved_at` / `approved_by` | the G4 record — present exactly when approved, retained through supersession; who and when, per ADR 0004's durable-record rule |

- **There is no `sent` status.** Sending is a human act outside the
  system, recorded on the lead lifecycle; a draft record that claims
  to be sent refuses `draft_record_malformed` by vocabulary. The
  teeth are the allowlist: a record carrying anything else — a second
  channel, a preview token as a structured field, scoring internals,
  operator session data — refuses `draft_record_overprivileged`. A
  body may embed the prospect's preview link as *text*; the record
  never carries tokens as fields.
- A record whose conditional G4 fields disagree with its status — an
  `approved` record missing its approver, a `prepared` record
  carrying approval fields, a `superseded` record carrying only half
  its retained G4 record — refuses `draft_record_malformed`.

## 2. Preparation — the ordered verdicts

The first verdict wins, and the order is load-bearing:

| # | Verdict | Rule |
|---|---|---|
| 1 | refuse `draft_record_malformed` | the request does not name a workspace, a lead, the lead's verified business name, the external draft id, the channel, the wording and a replay-stable instant |
| 2 | refuse `suppressed_no_draft` | **any suppression row for the key, fail-closed — before the one-draft guard and every compliance judgment.** Opt-out blocks outreach whatever else is true, first message or follow-up |
| 3 | refuse `lead_already_drafted` | a live (`prepared` or `approved`) draft exists for the lead — V1's `!draft_id` guard; a malformed live row blocks too, fail-closed: never risk two live drafts |
| 4 | refuse `recipient_channel_unverified` | `contact_verified` is not the recorded human judgment, or the channel fails V1's syntax check |
| 5 | refuse `sender_inaccurate` / `sender_deceptive` | §5 |
| 6 | refuse `subject_deceptive` / `subject_inaccurate` | §5 |
| 7 | refuse `postal_address_invalid` | §5 |
| 8 | refuse `opt_out_missing` | §5 |
| 9 | record `prepared` | — no G4 fields: approval is a human act recorded at G4, never a preparation output |

- **The demo-domain refusal stays where it shipped.** V1's
  `example.*` refusal — so demo and fixture rows can never be drafted
  — lives in the `03-gmail-draft` eligibility code, and the check
  asserts the workflow file still carries it; the module does not
  duplicate it, because every fixture domain is `example.invalid` by
  the fixture policy and a live store never carries an `example.*`
  channel ([public contact §4](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)
  already refused them at ingestion).
- A prepared draft is one draft for one lead on one manual execution.
  What the workflow graph looks like is platform work after G1; no
  workflow JSON lands with this contract.

## 3. Preservation — approved drafts are preserved

- **The words the human approved are the words that exist.** G4
  approval adds who and when and changes nothing else. From then the
  record is final: any later difference — wording, recipient,
  sender, or the G4 record itself — refuses
  `approved_draft_immutable`. There is no edit path.
- **A change is a new draft, never an edit.** The old draft is
  superseded — append-only: the record persists, still addressable,
  its G4 record retained — and the new draft enters preparation with
  every check re-run, suppression first. A superseded draft cannot be
  superseded again (`draft_not_live`), and it can never be approved
  (`draft_not_prepared`).
- **One live draft per lead.** While a `prepared` or `approved` draft
  is live, the lead refuses re-drafting; supersession is the only way
  liveness ends. This is V1's guard — a row with a `draft_id` was
  never re-selected — restated as the V2 record shape.
- **A follow-up draft is not a second path.** It is a new draft on
  this same path, after supersession, re-checked from scratch —
  suppression first, always. The milestone's acceptance line, held at
  the draft boundary: an opt-out row refuses the follow-up even when
  the first draft was long superseded.
- **Gmail-side preservation:** the system never deletes or overwrites
  the operator's draft. V1's duplicate-draft guard is preserved and
  asserted: a create that returns no id is checked against Gmail
  before any retry — never create a duplicate.

## 4. G4 — the outreach approval gate

| Rule | Enforcement |
|---|---|
| only a `prepared` draft approves | approving an approved or superseded record refuses `draft_not_prepared` |
| suppression is re-read at G4 | a row that appeared after preparation refuses `suppressed_no_draft` — the lifecycle's "checked at draft preparation **and** at send time," at the last system look before the human sends |
| G4 records who and when | `approved_at` / `approved_by` are required at approval and immutable after; an agent may prepare the evidence, never the approval ([ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md)) |
| what G4 reviews | recipient, subject, body, sender, suppression — the record's own fields; the human reads the draft, the system records the decision |

- G4 approval reproduces exactly: approving the story's prepared form
  at the seed's recorded instant, by the seed's recorded operator,
  must yield byte-identically the seed's own approved record — the
  check rehearses this against the frozen seed.
- What G4 does **not** do: send. Approval moves `outreach_ready` to
  `approved` on the lead lifecycle and nothing else; the send is the
  operator's, in Gmail, outside the system.

## 5. The compliance teeth

"Applicable compliance" freezes to the CAN-SPAM-aligned operational
rules a commercial email needs — truthful identification, a
non-deceptive subject, a valid physical postal address, and a working
opt-out. The freeze is the rule set and its refusals, not legal
advice; the non-negotiables ([AGENTS.md](../../AGENTS.md) — never
send, never contact-form-submit) sit above all of it.

| Requirement | Frozen rule | Refusal |
|---|---|---|
| accurate sender | the body self-identifies the sender's real business; the workspace must have a recorded sender identity, and it must never be the recipient's own business name — no impersonating the prospect back to themselves | `sender_inaccurate` / `sender_deceptive` |
| accurate subject | no faked reply or forward threading (`re:`, `fwd:`, `fw:` — case-insensitive), and the subject names the recipient's own verified business, so a misdirected or wrongly-merged draft refuses | `subject_deceptive` / `subject_inaccurate` |
| valid business postal address | every body carries the workspace's recorded business postal address, **verbatim**; V1's template placeholder `[INSERT VALID BUSINESS POSTAL ADDRESS]` refuses — an unfilled template never drafts — and no recorded address refuses too | `postal_address_invalid` |
| opt-out | every body carries the unsubscribe line — V1's `reply unsubscribe`, preserved; honoring it is already frozen: a reply opt-out writes the suppression row, terminal, blocking every later outreach and follow-up | `opt_out_missing` |

- The teeth are presence-and-shape, and the freeze is honest about
  that: whether the address is deliverable and the wording fair is
  the human's G4 judgment. What the rules guarantee is that no draft
  can reach G4 without an identified sender, an honest subject, a
  postal address and an opt-out line — the reviewer never has to
  catch a missing footer that structurally cannot be missing.
- Claims accuracy is upstream: the site the draft points to is
  G3-approved ([generation approval](GENERATION-APPROVAL.md)), and the
  redesign segment's copy rules
  ([ADR 0005](../adr/0005-explicit-redesign-segment.md)) already
  forbid claiming a site is broken or unauthorized to change.

## 6. No automated bulk send in the MVP

- **One draft per manual execution** — V1's `slice(0,1)`, preserved.
  A preparation request naming two leads refuses `bulk_send_forbidden`,
  and so does a request naming the same lead twice: a duplicated row
  is a bulk request, not a silent retry. Nothing is silently
  truncated; the request itself is out of contract.
- **The module has no send path at all.** The frozen export surface
  of `src/outreach/outreach-rules.mjs` carries no send, deliver,
  dispatch or SMTP function, and no import — asserted by the check
  from the module source, the same way the notifications contract
  made its payload structurally unable to address a prospect.
- **The V1 graph stays draft-only.** Every Gmail node in
  `workflows/03-gmail-draft.json` stays `resource: draft`,
  `operation: create`, and the check fails on any `send` operation
  anywhere in the graph. n8n stays a notifier
  ([notifications §6](NOTIFICATIONS-AND-FOLLOW-UP.md)); no node in any
  frozen workflow delivers to a prospect.

## 7. What this contract does not define

| Topic | Owned by |
|---|---|
| Follow-up eligibility, the qualifying set, notification mechanics | [engagement notifications and follow-up](NOTIFICATIONS-AND-FOLLOW-UP.md) |
| Suppression rows, opt-out ingestion and honoring | [public contact verification](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md), [lead store](LEAD-STORE-AND-LIFECYCLE.md) |
| G3 site approval, outreach eligibility from approved artifacts | [generation approval](GENERATION-APPROVAL.md) |
| Preview link issuance, expiry, revocation, safe failure | [preview links and safety](PREVIEW-LINKS-AND-SAFETY.md) |
| The manual send, lead lifecycle states, G4's human ownership | [lifecycle §3](../architecture/LIFECYCLE-AND-REVIEW-GATES.md), [ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md) |
| Where draft records persist | platform workstream; open point 3 |
| The live Gmail adapter, the V2 workflow graph | platform workstream, after G1 |

## 8. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. **The subject rule** — today it freezes *no fake threading* plus
   *names the recipient's own business* (the V1 template satisfies
   both). Should a per-workspace subject template be frozen at the
   platform layer, or is the rule the right contract level?
2. **The sender identity and postal address source of record** —
   per-workspace configuration today; should it be a verified
   business-facts record of the operator's own business (mirroring
   the [business facts](BUSINESS-FACTS-AND-ASSETS.md) contract for
   leads), and who verifies it and how often?
3. **Where draft records persist** — the D1 mirror (platform
   workstream) or an R2 prefix, mirroring the activity and
   notifications contracts' open points.
4. **Binding G4 to the artifact hash** — ADR 0004 wants who, when,
   *and what artifact*; the draft record carries the copy but not
   the artifact hash today. Additive, or is the G3 linkage enough?
5. **Supersession triggers** — explicit operator action only today;
   should G3's regenerate path supersede a live draft automatically?
6. **A `follow_up_to` reference** — provenance linking a follow-up
   draft to the first draft it superseded; deliberately not in v1.
7. **Send receipts** — the manual send is recorded on the lead
   lifecycle; whether an outreach record mirrors it is additive,
   G7-gated.
8. **Demo-domain enforcement placement** — V1's `example.*` refusal
   lives in the V1 eligibility layer; should the V2 module carry it
   too once a fixture policy allows non-example domains?

## 9. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/outreach-check.mjs`. A fixture change fails the check until
  the pin is updated deliberately (AGENTS.md freeze policy; never
  re-freeze to make an unexplained failure green — include the full
  fixture diff in the pull request).
- The fixture is fictional. The sender identity and postal address
  are invented; every scenario entry is marked `seed_story` (its
  values are the lead query seed's own frozen rows, cross-read so the
  two cannot drift) or `hypothetical` (scenario data on clearly
  fictional leads), and the check requires the marking. The draft
  story's body is composed rehearsal data — the seed's own
  `draft_body` column is a placeholder note, not a message — while
  its channel, subject, draft id, preparation instant, G4 record and
  suppression row are the seed's verbatim.
- The check requires every frozen refusal code, status and deceptive
  subject prefix to be rehearsed, so no dead vocabulary can accrete;
  it replays every preparation twice and requires byte-identical
  output; and it proves the verdict order is load-bearing by
  re-running each suppressed case without its rows and requiring the
  next verdict in the frozen order to appear.
- The check cross-reads the shipped `workflows/03-gmail-draft.json`:
  draft-create-only, the placeholder refusal, the unsubscribe line,
  the `example.*` refusal, the one-draft `slice(0,1)` and the
  duplicate-draft guard. The V1 file itself is never edited by this
  contract — it is the baseline being preserved.
- Wiring the check into the CI job list is a change to
  `.github/workflows/validate.yml` and the AGENTS.md commands list,
  landed with this contract.

## References

- [Engagement notifications and follow-up](NOTIFICATIONS-AND-FOLLOW-UP.md)
  — its §5 and §7 deferral is answered here; its suppression-first
  fail-closed order this contract mirrors at the draft boundary
- [Public contact verification and suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)
  — the verified-channel and opt-out rules the teeth above consume
- [Lead store and lifecycle](LEAD-STORE-AND-LIFECYCLE.md) and [lead
  query and operator views](LEAD-QUERY-AND-OPERATOR-VIEWS.md) — the
  store this contract re-reads, and the seed the fixture's story is
- [Generation approval](GENERATION-APPROVAL.md) — G3 keeps rejected
  output un-contactable, so a draft presupposes an approved artifact
- [Preview links and safety](PREVIEW-LINKS-AND-SAFETY.md) — the link
  a body may carry as text, and its fail-safe resolution
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 reviews this contract; its §3 preparation row and its §6
  failure rules this contract freezes operationally; G4 stays the
  only approval and G7 the only release evidence
- [ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md) —
  why outreach is prepared by the system, approved by a human, and
  sent by a human
- [V1 baseline inventory](V1-BASELINE-INVENTORY.md) — the preserved
  `03-gmail-draft` semantics this contract must not weaken
- [AGENTS.md](../../AGENTS.md) — non-negotiables: never send, never
  contact-form-submit, fictional fixtures only
