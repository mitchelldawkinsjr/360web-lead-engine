# ADR index

| ADR | Status | Decision |
|---|---|---|
| [0001](0001-modular-monolith-versioned-contracts.md) | Proposed | Modular monolith, independently deployable, versioned contracts, workspace-scoped models |
| [0002](0002-ownership-boundaries.md) | Accepted | Three-party ownership across Lead Engine, Launch & Own, and 360Web Solutions |
| [0003](0003-website-first-free-claim.md) | Accepted | Build the website first and give it away; charge for optional help |
| [0004](0004-human-review-gates-and-manual-outreach.md) | Accepted | Human site/outreach approval and manual sending in the MVP |
| [0005](0005-explicit-redesign-segment.md) | Proposed | Existing-site redesign is a separate reviewed segment |
| [0006](0006-vps-node-sqlite-stack.md) | Accepted | API and dashboard as Node processes on the owner's VPS, SQLite storage, previews on their own subdomain, Cloudflare as proxy only; React for the dashboard still open |

Format: one decision per file, `NNNN-short-title.md`, with Status, Date, Context,
Decision, Consequences, Alternatives, and References. Supersede rather than
rewrite.
