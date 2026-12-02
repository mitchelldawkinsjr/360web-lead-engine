# Lifecycle and review gates

This document defines how a lead, a website, an outreach message, and a claim move
through V2, and who must approve each gate. V1 states and behaviors are preserved;
V2 adds states alongside them.

## 1. Lead lifecycle

V1 qualification produces `needs_review`, `review`, `hold`, and later manual
statuses (`approved`, `contacted`, `converted`, `opted_out`). V2 keeps those and
adds an explicit `segment` so existing-site work cannot hide inside scoring.

| State | Meaning | Allowed next | Owner |
|---|---|---|---|
| `discovered` | A source suggests a possible opening | `intake` or discard | Discovery |
| `intake` | A human recorded a verified registration row | `research` | Operator |
| `researched` | Evidence collected; verification fields still human-owned | `needs_review` | Research |
| `needs_review` | Incomplete verification, hold reason, or low confidence | `review`, `hold`, `suppressed` | Human reviewer |
| `review` | Eligible for a website/outreach package | `site_approved`, `hold`, `suppressed` | Human reviewer |
| `site_approved` | Website concept approved for use | `outreach_ready` | Human reviewer |
| `outreach_ready` | Draft prepared and suppressed-checked | `approved`, `hold` | Human reviewer |
| `approved` | A human approved this draft and recipient | `sent`, `hold`, `suppressed` | Human reviewer |
| `sent` | Sent manually outside the system | `engaged`, `converted`, `opted_out` | Operator |
| `engaged` | Qualifying human activity observed | `claim`, `converted`, `opted_out` | Operator |
| `claim` | Owner verified and tier chosen | `launched`, `declined` | L&O + Lead Engine |
| `launched` | Site published on the customer's accounts | `service`, `closed` | L&O |
| `converted` | Paid optional service sold | `service`, `closed` | 360Web Solutions |
| `opted_out` / `suppressed` | Do not contact again | terminal | Operator |

Rules:

- `hold` is not a soft yes. A record leaves hold only when the missing evidence is
  recorded and a human re-reviews it.
- Suppression is checked at draft preparation **and** at send time. Suppression
  rows are never deleted.
- A missing search result does not move `website_status`; only a documented review
  does.
- V1 `existing` keeps `hold`. Redesign is a separate segment with its own gate.

### Redesign segment (separately reviewed)

| Rule | Requirement |
|---|---|
| Entry | Existing site is a demonstrable improvement opportunity, with evidence |
| Default | Off; requires explicit enabling per workspace |
| Eligibility | Separate scoring/segment; must never alter `no_site` eligibility |
| Review | Separate human approval before any redesign outreach |
| Copy | Must not claim the current site is broken, absent, or unauthorized to change |
| Exit | `hold` if the owner declines or the evidence is stale |

See [ADR 0005](../adr/0005-explicit-redesign-segment.md).

## 2. Website artifact lifecycle

```text
draft → validated → approved → frozen (ZIP + preview) → superseded
                    │
                    └── rejected (reason recorded; no outreach)
```

| State | Evidence required | Gate |
|---|---|---|
| `draft` | Generated from verified facts and licensed assets | — |
| `validated` | Facts match evidence; assets licensed; links work; no placeholder contact data | Automated checks |
| `approved` | Human confirms accuracy, tone, and suitability | **G3 Site approval** |
| `frozen` | Immutable ZIP hash + preview rendered from the same files | Artifact check |
| `superseded` | A newer approved version exists; old version remains addressable | Audit |

The preview and the ZIP must be generated from the same file set. If they diverge,
the artifact is not approved.

## 3. Outreach lifecycle

```text
none → prepared → approved → sent (manual) → engaged → claimed / declined / suppressed
```

| Gate | Required | Who |
|---|---|---|
| Preparation | Recipient is a publicly advertised business channel; suppression clear; unsubscribe and postal address present | System + operator |
| **G4 Outreach approval** | Human reads recipient, subject, body, and claims; sets `approved` | Human reviewer |
| Send | Manual, outside automation; no workflow sends | Operator |
| Follow-up | Only after qualifying engagement; honor opt-out immediately | Operator |

No automatic sending, no contact-form submission, and no more than one draft per
manual execution in the V1-compatible path.

## 4. Claim and handoff lifecycle

```text
preview → claim_started → owner_verified → tier_chosen → delivered → launched
                                              │
                                              ├── free: ZIP + optional L&O handoff
                                              ├── guided ($99): assisted launch
                                              └── done-for-you ($299 intro / $399 after 5 paid launches)
```

| Gate | Required | Who |
|---|---|---|
| **G5 Claim/handoff** | Owner verification recorded; artifact hash matches approved version; tier terms disclosed | Lead Engine + L&O |
| Free delivery | ZIP downloadable without payment or call | Lead Engine |
| L&O import | Bundle validates; owner authorizes the account | L&O |
| **G6 Publication** | Explicit customer approval in L&O | Customer + L&O |
| Paid service | Separate order; no effect on website ownership | 360Web Solutions |

Pricing is configuration, not scoring logic. Changing a price must not change
eligibility or the free path.

## 5. Review gates (all work)

| Gate | Question | Evidence | Approver |
|---|---|---|---|
| **G0 Scope** | Is this in the claimed workstream and allowed paths? | Claim comment with branch and starting commit | Coordinator or owner |
| **G1 Spec/contract** | Is the behavior and contract agreed before code? | Spec or ADR, examples, migration note | Module owner + consumers |
| **G2 CI** | Do existing and new checks pass? | `node tests/check.mjs`, `node tests/docs-check.mjs` | CI + reviewer |
| **G3 Site approval** | Is the website accurate, licensed, and appropriate? | Artifact hash, evidence links, preview | Human reviewer |
| **G4 Outreach approval** | Is this message truthful, compliant, and suppressible? | Recipient, copy, suppression check | Human reviewer |
| **G5 Claim/handoff** | Can the owner receive the exact approved site? | Manifest, hash, verification record | Lead Engine + L&O |
| **G6 Publication** | Did the customer authorize publication? | L&O approval record | Customer + L&O |
| **G7 Release** | Is it safe to enable/deploy? | Test output, rollback note, owner sign-off | Owner |
| **G8 Learning** | What changed in conversion, cost, or quality? | Attribution report | Owner |

An agent may prepare evidence for any gate. An agent may not approve G3–G7 on the
owner's behalf, and may never claim a live send, publication, or payment happened
because a mock or offline test passed.

## 6. Failure and suppression rules

- Duplicate detection is provisional (`name + city` in V1). Never merge records
  automatically; record a merge decision.
- If an external write partially succeeds (for example, a draft exists but the
  sheet update failed), check the external system before retrying. Do not create a
  duplicate.
- A failed generation or artifact check blocks outreach; it does not fall back to
  an older unapproved artifact.
- Opt-out, complaint, or owner objection moves the record to `suppressed`
  immediately and stops follow-up.
- Cost and engagement events are append-only. Corrections are new events, not
  edits.

## References

- [V2 architecture](V2-ARCHITECTURE.md)
- [Ownership boundaries](OWNERSHIP-BOUNDARIES.md)
- [ADR 0004: human review gates](../adr/0004-human-review-gates-and-manual-outreach.md)
- [V1 README](../../README.md)
