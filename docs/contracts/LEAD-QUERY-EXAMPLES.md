# Lead query examples

**Status:** Proposed, revision 1 — a companion to the
[Lead query and operator views contract](LEAD-QUERY-AND-OPERATOR-VIEWS.md)
(`schema_version: 1`, proposed, awaiting G1 sign-off). It adds no semantics:
every field, filter value, order, and outcome below is already fixed by that
contract and its frozen rehearsal, `node tests/lead-query-check.mjs`.

Every value below is **copied from the frozen data fixture**
[`tests/fixtures/lead-query/seed.sql`](../../tests/fixtures/lead-query/seed.sql)
as applied on top of the frozen lead-store schema: the payloads were read back
from a throwaway SQLite database using the same projections the check uses.
The mutation examples (§5–6 below; contract §6–7) replay the exact sequence
the check rehearses,
on the frozen mutation clock `2026-12-02T13:00:00.000Z`, so a reviewer can
re-derive every line. All data is fictional (`.invalid` throughout); no real
business appears here.

These examples are **endpoint-agnostic**: no paths, methods, status codes,
auth headers, pagination envelopes, or payload caps appear anywhere below.
Those belong to the authenticated admin API contract (workstream E), which
carries these views over HTTP. When that contract lands, the
dashboard/API consumption mapping cites the endpoints against these payload
shapes; until then nothing here may be read as guessing an endpoint.

`engagement_score` is `null` in every payload, in every view, in v1 — the
reserved slot that keeps the two scores from ever collapsing
([contract §1](LEAD-QUERY-AND-OPERATOR-VIEWS.md)).

## 1. List rows ([contract §2](LEAD-QUERY-AND-OPERATOR-VIEWS.md))

The first three rows of the default list (`opportunity_score DESC,
updated_at DESC, lead_id ASC`) for the fixture workspace. The first row is a
suppressed lead: lists never hide it, they flag it.

```json
[
  {
    "workspace_id": "5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41",
    "lead_id": "mi:harbor light roofing:hastings",
    "business_name": "Harbor Light Roofing",
    "city": "Hastings",
    "industry": "Roofing",
    "state": "opted_out",
    "segment": "no_site",
    "website_status": "not_found_after_review",
    "opportunity_score": 91,
    "engagement_score": null,
    "operating_verified": "yes",
    "contact_verified": "yes",
    "suppression_reasons": ["reply_opt_out"],
    "updated_at": "2026-11-29T08:15:00.000Z"
  },
  {
    "workspace_id": "5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41",
    "lead_id": "mi:harbor light repair:hastings",
    "business_name": "Harbor Light Repair",
    "city": "Hastings",
    "industry": "Auto Repair",
    "state": "needs_review",
    "segment": "no_site",
    "website_status": "not_found_after_review",
    "opportunity_score": 85,
    "engagement_score": null,
    "operating_verified": "yes",
    "contact_verified": "no",
    "suppression_reasons": [],
    "updated_at": "2026-11-23T12:00:00.000Z"
  },
  {
    "workspace_id": "5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41",
    "lead_id": "mi:front porch bakery:hastings",
    "business_name": "Front Porch Bakery",
    "city": "Hastings",
    "industry": "Bakery",
    "state": "review",
    "segment": "no_site",
    "website_status": "not_found_after_review",
    "opportunity_score": 72,
    "engagement_score": null,
    "operating_verified": "yes",
    "contact_verified": "yes",
    "suppression_reasons": [],
    "updated_at": "2026-11-25T08:00:00.000Z"
  }
]
```

A filtered query is a key/value map over the frozen vocabulary; filters
combine with AND. The endpoint that carries them is E's; the semantics are
fixed here.

```text
filters: q=harbor, website_status=not_found_after_review, suppression=false
result:  mi:harbor light repair:hastings
```

The other frozen sort (`updated`) returns the fixture workspace in this
order, and bounded pages are deterministic over it (page caps are E's layer):

```text
sort=updated:      mi:harbor light roofing:hastings, mi:quiet harbor books:grand rapids,
                   mi:westside gutter pros:grandville, mi:riverbend auto detailing:hastings,
                   mi:sunset pressure washing:hastings, mi:front porch bakery:hastings,
                   mi:corner cafe cleaning:hastings, mi:lakeside lawn care:grand rapids,
                   mi:harbor light repair:hastings
page 2 (size 3,
default sort):     mi:corner cafe cleaning:hastings, mi:riverbend auto detailing:hastings,
                   mi:quiet harbor books:grand rapids
```

## 2. Operator review queues ([contract §3](LEAD-QUERY-AND-OPERATOR-VIEWS.md))

A queue is a named filter, so a queue payload is a list payload (§1 shapes)
restricted by `state` plus the suppression-exclusion presentation rule.
Membership, in default order:

```text
needs_review:  mi:harbor light repair:hastings, mi:westside gutter pros:grandville
               (mi:lakeside lawn care:grand rapids is excluded — it has a suppression row)
review:        mi:front porch bakery:hastings, mi:corner cafe cleaning:hastings
hold:          mi:riverbend auto detailing:hastings
               hold reason (from its most recent audit row):
               "fixture: website check inconclusive - searches returned mixed
                results; hold pending owner-verified evidence"
```

The `suppressed` view lists every suppression row in the workspace, joined to
its lead when one exists — including the key with no lead row, whose join
fields read back as `null` (the offline rehearsal prints them as
`no lead row` / `none`) — newest first:

```json
[
  {
    "lead_id": "mi:harbor light roofing:hastings",
    "reason": "reply_opt_out",
    "business_name": "Harbor Light Roofing",
    "state": "opted_out"
  },
  {
    "lead_id": "mi:ghost business:hastings",
    "reason": "complaint",
    "business_name": null,
    "state": null
  },
  {
    "lead_id": "mi:sunset pressure washing:hastings",
    "reason": "owner_objection",
    "business_name": "Sunset Pressure Washing",
    "state": "suppressed"
  },
  {
    "lead_id": "mi:lakeside lawn care:grand rapids",
    "reason": "intake_do_not_contact",
    "business_name": "Lakeside Lawn Care",
    "state": "needs_review"
  }
]
```

## 3. Lead detail — active lead ([contract §4–5](LEAD-QUERY-AND-OPERATOR-VIEWS.md))

`mi:harbor light repair:hastings`, a lead sitting in `needs_review` with
unverified public contact. The stored row rides along as stored — V1 bridge
columns included, empty strings and all — then the additions the contract
fixes: the reserved `engagement_score`, read-only evidence newest first, the
append-only timeline (creation marked by `from_state: null`), suppression
rows (none here), and `allowed_next_transitions` derived live from the rule
seed.

```json
{
  "workspace_id": "5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41",
  "lead_id": "mi:harbor light repair:hastings",
  "business_name": "Harbor Light Repair",
  "city": "Hastings",
  "registered_date": "2026-11-18",
  "industry": "Auto Repair",
  "source_url": "https://registry.example.invalid/filing/harbor-light-repair",
  "operating_verified": "yes",
  "website_status": "not_found_after_review",
  "website_url": "",
  "public_email": "crew@harborlightrepair.example.invalid",
  "contact_url": "",
  "contact_verified": "no",
  "opportunity_score": 85,
  "segment": "no_site",
  "state": "needs_review",
  "research_status": "researched",
  "ai_note": "fixture: advisory note",
  "offer": "",
  "draft_subject": "",
  "draft_body": "",
  "draft_id": "",
  "created_at": "2026-11-20T09:10:00.000Z",
  "updated_at": "2026-11-23T12:00:00.000Z",
  "engagement_score": null,
  "evidence": [
    {
      "evidence_id": "evd_hlr_03",
      "kind": "contact_channel",
      "observed": "crew@harborlightrepair.example.invalid",
      "source_url": "https://registry.example.invalid/filing/harbor-light-repair",
      "observed_at": "2026-11-23T10:30:00.000Z",
      "recorded_by": "fixture-research",
      "note": "fixture: public email on the filing; verification pending"
    },
    {
      "evidence_id": "evd_hlr_02",
      "kind": "website_check",
      "observed": "https://harborlightrepair.example.invalid",
      "source_url": "https://search.example.invalid/?q=%22harbor+light+repair%22+hastings",
      "observed_at": "2026-11-23T09:00:00.000Z",
      "recorded_by": "fixture-operator",
      "note": "fixture: multiple searches found no site; human recorded not_found_after_review"
    },
    {
      "evidence_id": "evd_hlr_01",
      "kind": "research_link",
      "observed": "https://registry.example.invalid/filing/harbor-light-repair",
      "source_url": "https://registry.example.invalid/filing/harbor-light-repair",
      "observed_at": "2026-11-22T11:00:00.000Z",
      "recorded_by": "fixture-research",
      "note": "Fictional fixture evidence; never contact."
    }
  ],
  "timeline": [
    {
      "transition_id": "tr_hlr_01",
      "from_state": null,
      "to_state": "discovered",
      "reason": "fixture: source row suggested an opening",
      "actor": "fixture-ingest",
      "occurred_at": "2026-11-20T09:10:00.000Z"
    },
    {
      "transition_id": "tr_hlr_02",
      "from_state": "discovered",
      "to_state": "intake",
      "reason": "fixture: human recorded a verified registration row",
      "actor": "fixture-ingest",
      "occurred_at": "2026-11-21T10:10:00.000Z"
    },
    {
      "transition_id": "tr_hlr_03",
      "from_state": "intake",
      "to_state": "researched",
      "reason": "fixture: registration recorded from public filing",
      "actor": "fixture-research",
      "occurred_at": "2026-11-22T11:10:00.000Z"
    },
    {
      "transition_id": "tr_hlr_04",
      "from_state": "researched",
      "to_state": "needs_review",
      "reason": "fixture: evidence collected; public contact channel unverified",
      "actor": "fixture-research",
      "occurred_at": "2026-11-23T12:00:00.000Z"
    }
  ],
  "suppression": [],
  "allowed_next_transitions": ["hold", "review", "suppressed"]
}
```

## 4. Lead detail — terminal, suppressed lead

`mi:harbor light roofing:hastings`, a lead that walked the full chain to
`opted_out`. The V1 bridge columns are populated as stored — price text is
bridge data, not query semantics — the suppression row is impossible to miss,
and a terminal state offers no next transition: the dashboard never draws an
action the store would abort. The timeline below shows the first and last of
its ten rows; the full chain (`discovered` through `opted_out`) is in the
fixture.

```json
{
  "workspace_id": "5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41",
  "lead_id": "mi:harbor light roofing:hastings",
  "business_name": "Harbor Light Roofing",
  "city": "Hastings",
  "registered_date": "2026-11-03",
  "industry": "Roofing",
  "source_url": "https://registry.example.invalid/filing/harbor-light-roofing",
  "operating_verified": "yes",
  "website_status": "not_found_after_review",
  "website_url": "",
  "public_email": "contact@harborlightroofing.example.invalid",
  "contact_url": "",
  "contact_verified": "yes",
  "opportunity_score": 91,
  "segment": "no_site",
  "state": "opted_out",
  "research_status": "researched",
  "ai_note": "",
  "offer": "Done-for-you launch $299",
  "draft_subject": "A website concept for Harbor Light Roofing",
  "draft_body": "fixture: draft body placeholder",
  "draft_id": "fixture-draft-001",
  "created_at": "2026-11-20T09:05:00.000Z",
  "updated_at": "2026-11-29T08:15:00.000Z",
  "engagement_score": null,
  "timeline": [
    {
      "transition_id": "tr_hlr2_01",
      "from_state": null,
      "to_state": "discovered",
      "reason": "fixture: source row suggested an opening",
      "actor": "fixture-ingest",
      "occurred_at": "2026-11-20T09:05:00.000Z"
    },
    {
      "transition_id": "tr_hlr2_10",
      "from_state": "sent",
      "to_state": "opted_out",
      "reason": "fixture: owner replied asking not to be contacted",
      "actor": "fixture-operator",
      "occurred_at": "2026-11-29T08:15:00.000Z"
    }
  ],
  "suppression": [
    {
      "lead_id": "mi:harbor light roofing:hastings",
      "reason": "reply_opt_out",
      "suppressed_at": "2026-11-29T08:15:00.000Z",
      "suppressed_by": "fixture-operator",
      "note": "fixture: owner replied asking not to be contacted"
    }
  ],
  "allowed_next_transitions": []
}
```

The same provisional key in the second fixture workspace
(`6e2d3f45-…`) is a different lead — `state: "discovered"`,
`opportunity_score: 50` — and only that workspace's queries return it.

## 5. Manual qualification action ([contract §6](LEAD-QUERY-AND-OPERATOR-VIEWS.md))

An action is `(workspace_id, lead_id, to_state, actor, reason)`. Applied
against the fixture lead above, sitting in `needs_review`:

```json
{
  "workspace_id": "5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41",
  "lead_id": "mi:harbor light repair:hastings",
  "to_state": "hold",
  "actor": "fixture-operator",
  "reason": "fixture: public contact channel unverified; hold pending verification"
}
```

The outcome, with the one audit row it wrote (the store trigger remains the
backstop; the action made no external calls):

```json
{
  "outcome": "applied",
  "from_state": "needs_review",
  "to_state": "hold",
  "audit": {
    "from_state": "needs_review",
    "to_state": "hold",
    "reason": "fixture: public contact channel unverified; hold pending verification",
    "actor": "fixture-operator",
    "occurred_at": "2026-12-02T13:00:00.000Z"
  }
}
```

Rejections, with zero writes:

```json
{ "outcome": "rejected", "current_state": "hold" }
```

```json
{ "outcome": "not_found" }
```

The first is the rule-first rejection for `to_state: "site_approved"` from
`hold` — no rule seeds that transition, so the operator sees the rule error
and nothing is written. The second is an id that does not exist in the
action's workspace; another workspace's lead is never matched.

## 6. Batch selection ([contract §7](LEAD-QUERY-AND-OPERATOR-VIEWS.md))

One qualification action applied to many leads: one `to_state`, one `actor`,
one shared `reason`, many `(workspace_id, lead_id)` pairs. Starting from the
freshly applied fixture with the §5 action already taken (so the batch below
matches the check's rehearsal exactly):

```json
{
  "workspace_id": "5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41",
  "to_state": "review",
  "actor": "fixture-operator",
  "reason": "fixture: batch requalify - searches re-run and recorded 2026-12-02",
  "lead_ids": [
    "mi:westside gutter pros:grandville",
    "mi:quiet harbor books:grand rapids",
    "mi:lakeside lawn care:grand rapids",
    "mi:harbor light repair:hastings",
    "mi:no such business:hastings"
  ]
}
```

Per-lead gating, per-lead outcomes — never silently skipped:

```json
{
  "outcomes": [
    { "lead_id": "mi:westside gutter pros:grandville", "outcome": "applied", "from_state": "needs_review" },
    { "lead_id": "mi:quiet harbor books:grand rapids", "outcome": "rejected", "current_state": "intake" },
    { "lead_id": "mi:lakeside lawn care:grand rapids", "outcome": "applied", "from_state": "needs_review" },
    { "lead_id": "mi:harbor light repair:hastings", "outcome": "applied", "from_state": "hold" },
    { "lead_id": "mi:no such business:hastings", "outcome": "not_found" }
  ]
}
```

Every applied lead got its own audit row sharing the batch reason;
`mi:lakeside lawn care` applied **despite its suppression row** — suppression
gates contact, not qualification. A replayed batch cannot double-apply: each
already-moved lead comes back `rejected` with its current state and no audit
row is written anywhere.

## References

- [Lead query and operator views contract](LEAD-QUERY-AND-OPERATOR-VIEWS.md)
- [Lead store and lifecycle contract](LEAD-STORE-AND-LIFECYCLE.md)
- [Frozen data fixture](../../tests/fixtures/lead-query/seed.sql)
- [Offline rehearsal](../../tests/lead-query-check.mjs)
