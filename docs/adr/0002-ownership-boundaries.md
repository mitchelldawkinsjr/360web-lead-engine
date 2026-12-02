# 0002 — Three-party ownership boundaries

- **Status:** Accepted
- **Date:** 2026-12-02
- **Owners:** Lead Engine, Launch & Own, 360Web Solutions
- **Supersedes:** none

## Context

The journey spans discovery, a generated website, a claim, a launch on the
customer's own accounts, and optional paid help. Three systems/teams already touch
these steps. Without an explicit boundary, the Lead Engine will drift into
provisioning and publishing, or Launch & Own will accumulate lead data it should
not hold.

## Decision

Assign one owner per stage:

- **Lead Engine:** discovery, research/evidence, qualification, generation, preview
  artifacts, outreach, engagement, claims, pipeline state, cost and conversion
  attribution.
- **Launch & Own:** ZIP validation/import, user/provider authorization, private
  preview, explicit publication approval, customer-owned GitHub/Cloudflare
  provisioning, verification, education, and approved post-launch editing.
- **360Web Solutions:** paid services, fulfilment, customer relationship, and
  optional recurring service agreements.

Cross-boundary interactions use versioned handoff artifacts with a single owner.
The Lead Engine never holds L&O credentials or provisions customer accounts. L&O
never receives the lead database or suppression lists. The free claim is never
gated by payment or a call.

## Consequences

- Clear review ownership and a smaller blast radius for credentials.
- Some work must be coordinated across two parties instead of patched locally.
- Handoff contracts and their schemas become first-class review artifacts.
- Ambiguous work is resolved by the rules in the ownership document rather than
  by convenience.

## Alternatives considered

- **Lead Engine owns everything end to end.** Rejected: duplicates L&O's
  deployment/editor stack and concentrates customer credentials in the lead system.
- **L&O owns the claim and the lead record.** Rejected: turns L&O into a CRM and
  weakens suppression and attribution boundaries.
- **No formal boundary; decide per feature.** Rejected: the same ambiguity keeps
  recurring and creates security risk.

## References

- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)
- [ADR 0003: website-first, free claim](0003-website-first-free-claim.md)
