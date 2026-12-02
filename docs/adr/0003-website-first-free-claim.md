# 0003 — Website first, free claim

- **Status:** Accepted
- **Date:** 2026-12-02
- **Owners:** 360Web Solutions
- **Supersedes:** none

## Context

The V1 offer is a $299 / $99 / free DIY heuristic attached to a score. That
suggests a paid unlock and a sales gate. The owner direction is the opposite:
build the website before asking for a sale, show it, and give it away. Revenue
comes from optional assistance, implementation, and growth services.

## Decision

1. Generate a personalized website from verified public facts and licensed assets.
2. Validate and approve it, then freeze an immutable ZIP and a hosted preview from
   the same files.
3. Let a verified owner choose:
   - **Claim free ($0):** the exact website ZIP, downloadable without payment or a
     sales call, with optional L&O import or independent deployment.
   - **Guided launch ($99):** assisted launch.
   - **Done-for-you launch ($299 introductory; $399 after five successful paid
     launches):** hands-on implementation.
4. Sell customization, maintenance, SEO, automation, content, and growth services
   separately. Domain and third-party costs are separate and disclosed.
5. Keep pricing configurable and versioned per workspace. Never hardcode offers in
   the scoring engine, and never let a price change alter eligibility or the free
   path.
6. Declining or cancelling a paid service never removes the customer's website or
   their ability to export it.

## Consequences

- The free route must be a real, complete product path, not a teaser.
- The preview, ZIP, and claim delivery must be fast and reliable enough to carry
  the first impression without a call.
- Attribution must distinguish free claims, paid launches, and optional services.
- Pricing copy lives in configuration; the V1 README's $299/$99/free DIY text
  remains accurate for V1 workflows until they are migrated.

## Alternatives considered

- **Paid unlock before delivery.** Rejected by owner direction: it suppresses the
  strongest differentiator (seeing the actual site).
- **Mandatory hosting subscription.** Rejected: the customer owns the site and may
  host it anywhere.
- **Hardcode the new prices in scoring.** Rejected: prices change and scoring must
  stay about fit, not revenue.

## References

- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
- [ADR 0002: ownership](0002-ownership-boundaries.md)
