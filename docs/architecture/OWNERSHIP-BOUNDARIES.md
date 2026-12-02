# Ownership boundaries

Three parties own different parts of the journey. The boundary is a product and
security rule, not an org chart. When a change crosses one, the owning party
reviews it and the handoff artifact is recorded.

## Who owns what

| Stage | Lead Engine | Launch & Own (L&O) | 360Web Solutions |
|---|---|---|---|
| Discovery and source provenance | **Owns** | — | — |
| Research and evidence | **Owns** | — | — |
| Qualification, segment, hold reasons | **Owns** | — | — |
| Website generation | **Owns** | — | — |
| Preview + immutable ZIP | **Owns** | Consumes; validates on import | — |
| Outreach preparation and engagement | **Owns** | — | — |
| Claim verification and tier choice | **Owns** the record | **Owns** the account/auth experience | — |
| ZIP validation and import | Hands off | **Owns** | — |
| Private preview and publication approval | — | **Owns** | — |
| Customer GitHub / Cloudflare provisioning | — | **Owns** | — |
| Post-launch editing and education | Provides source artifact | **Owns** | May deliver paid help |
| Paid services, fulfilment, relationship | Records the order | — | **Owns** |
| Pricing configuration | **Owns** the config surface | Displays the offer | Sets commercial terms |
| Cost and conversion attribution | **Owns** | Emits launch outcome | Owns service revenue reporting |

## Hard boundaries

- **The free claim is never gated.** No payment, subscription, mandatory call, or
  sales conversation may be required to receive the ZIP. Optional services are
  separate and disclosed.
- **Lead Engine never holds L&O credentials** and never provisions a customer's
  GitHub, Cloudflare, DNS, or hosting. It hands off an artifact and a claim.
- **L&O never resells the lead database.** It receives only the artifact and the
  minimum claim context needed to verify the owner.
- **No silent cross-tenant access.** Every read and write is scoped by
  `workspace_id`; a support tool that needs more must be explicit and audited.
- **No ownership loss.** Declining or cancelling a paid service never disables the
  customer's site or their ability to export it.
- **No publication by the Lead Engine.** Only L&O, with the customer's explicit
  approval, publishes to the customer's accounts.

## Handoff artifacts

| From → To | Artifact | Contains | Must not contain |
|---|---|---|---|
| Lead Engine → L&O | Site bundle | Website files, `manifest.json` with schema version and hashes, generated metadata | OAuth tokens, private keys, internal notes, unrelated leads |
| Lead Engine → L&O | Claim handoff | Workspace + lead reference, verified owner reference, chosen tier, artifact hash | Payment card data, suppression lists, other prospects |
| L&O → Lead Engine | Launch outcome event | Claim id, artifact hash, launched/abandoned, timestamp, version | Customer credentials, private repository contents |
| 360Web → Lead Engine | Service order event | Order id, claim reference, service code, amount, status | Full customer record beyond what fulfilment needs |

Handoffs are versioned contracts. A receiver must reject an unknown major version
rather than guess.

## Decision rules for ambiguous work

1. If it provisions, publishes, edits, or authenticates a customer's accounts, it
   belongs to L&O.
2. If it finds, researches, qualifies, generates, previews, measures, or prepares
   outreach, it belongs to the Lead Engine.
3. If it is a paid human service or a recurring agreement, it belongs to 360Web
   Solutions, even when the Lead Engine records the order.
4. If two parties need it, define a contract and a single owner; do not copy the
   implementation into both.
5. If it would gate the free website, stop. That is out of policy, not a design
   trade-off.

## References

- [ADR 0002: three-party ownership](../adr/0002-ownership-boundaries.md)
- [ADR 0003: website-first, free claim](../adr/0003-website-first-free-claim.md)
- [V2 architecture](V2-ARCHITECTURE.md)
