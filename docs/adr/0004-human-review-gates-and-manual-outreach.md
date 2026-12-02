# 0004 — Human review gates and manual outreach

- **Status:** Accepted
- **Date:** 2026-12-02
- **Owners:** Lead Engine
- **Supersedes:** none

## Context

V1 already requires manual approval and manual sending. V2 adds generated websites,
engagement tracking, and claims, which increases the cost of a wrong automated
action: an inaccurate claim about a business, an unwanted message, or an
unauthorized publication. The MVP must stay trustworthy while learning.

## Decision

Keep humans on the judgment gates:

- **G3 Site approval:** a human confirms the generated site is accurate, licensed,
  and appropriate before it can be used in outreach.
- **G4 Outreach approval:** a human reviews recipient, subject, body, claims,
  suppression, unsubscribe instructions, and postal address before sending.
- **Manual send:** the system prepares at most one draft per manual execution; it
  never sends. No contact-form submission.
- **G5 Claim/handoff:** owner verification and artifact hash are checked before the
  ZIP or L&O handoff is released.
- **G6 Publication:** only the customer, in L&O, authorizes publication to their
  accounts.
- **G7 Release:** enabling a new automated stage requires owner sign-off and a
  rollback note.

Agents may prepare evidence for a gate. They may not approve it on the owner's
behalf, and may not report a live action as done based on a mock or offline test.

## Consequences

- Slower throughput than full automation, by design, during validation.
- Every gate must produce a durable record (who, when, what artifact/hash) so the
  decision is auditable.
- Automation can grow incrementally behind configuration once evidence supports it,
  without changing the gate definitions.

## Alternatives considered

- **Auto-send after generation.** Rejected: compliance and reputational risk, and
  it contradicts the preserved V1 behavior.
- **Auto-publish previews to customer accounts.** Rejected: crosses the L&O
  boundary and requires authorization the Lead Engine does not own.
- **Approval by checklist without artifact hash.** Rejected: the approved site
  could differ from the sent site.

## References

- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)
