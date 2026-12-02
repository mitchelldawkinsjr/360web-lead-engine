# 0005 — Explicit redesign segment

- **Status:** Proposed
- **Date:** 2026-12-02
- **Owners:** Lead Engine
- **Supersedes:** none

## Context

V1 holds every lead with an existing website (`website_status=existing` or a
`website_url`) with a −40 score and a `hold` outcome. That rule protects accuracy:
"improvable" is a judgment, and a wrong claim about a working business is costly.
The V2 opportunity includes businesses with a demonstrably improvable site, but
adding them by weakening the V1 rule would silently change eligibility and invalidate
existing expectations.

## Decision

Add redesign as a **separate segment with its own eligibility and review**:

- The default segment remains `no_site`, scored exactly as V1.
- `redesign` is opt-in per workspace and off by default.
- Entry requires recorded evidence that the current site is a demonstrable
  improvement opportunity; a missing or slow site alone is not enough.
- Redesign has its own scoring/qualification path and its own human approval gate.
  It must not reuse the V1 `not_found_after_review` path or reduce the `hold`
  conditions for `existing`.
- Outreach copy must not claim the current site is broken, absent, or authorized
  to change. It offers an alternative concept.
- If evidence is stale or the owner declines, the record returns to `hold`.

## Consequences

- V1 eligibility, tests, and expectations remain valid.
- Two segments must be modeled explicitly in data and reporting.
- Redesign throughput starts slower because evidence and review are stricter.
- A future decision to merge or retire the segment requires a new ADR, not a code
  tweak.

## Alternatives considered

- **Lower the existing-site penalty.** Rejected: silently weakens V1 eligibility
  and mixes two different offers in one score.
- **Treat "no site found quickly" as redesign-ready.** Rejected: absence of
  evidence is not evidence of a bad site.
- **Skip separate review because redesign is optional.** Rejected: the claim is
  more sensitive than a no-site claim and needs at least the same scrutiny.

## References

- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
- [V2 architecture](../architecture/V2-ARCHITECTURE.md)
- [V1 README](../../README.md)
