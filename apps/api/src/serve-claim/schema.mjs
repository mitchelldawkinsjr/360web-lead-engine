// Persistence for the claim CTA's two controls (M4 workstream A).
//
// docs/contracts/CLAIM-CTA-AND-TIER-OFFERS.md §3: the tier choice and the
// assistance request are two records, never one. Both are workspace-scoped,
// durable and append-only — a correction is a new record, never an edit. The
// tables live beside the M1 store in the same SQLite file (ADR 0006) and are
// created lazily, like the notification and preview-activity slices, so this
// feature lands without editing the shared migration index.
//
// The assistance record's columns are exactly the contract's allowlist plus
// an internal `recorded_at` audit column; the tier choice stores the
// contract's projection plus an internal deterministic `choice_id`. Neither
// table has a price, tier, contact channel or message body on the assistance
// side — the minimize-data allowlist is enforced before insert by
// `recordAssistanceRequest`, and the columns make a later leak impossible.

export const CLAIM_TIER_CHOICE_TABLE = 'claim_tier_choice';
export const CLAIM_ASSISTANCE_TABLE = 'claim_assistance_record';

export function ensureClaimCtaSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${CLAIM_TIER_CHOICE_TABLE} (
      workspace_id TEXT NOT NULL,
      choice_id TEXT NOT NULL,
      lead_ref TEXT NOT NULL,
      tier TEXT NOT NULL CONSTRAINT claim_tier_choice_domain
        CHECK (tier IN ('free', 'guided', 'done_for_you')),
      chosen_at TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, choice_id)
    );
    CREATE INDEX IF NOT EXISTS claim_tier_choice_by_lead
      ON ${CLAIM_TIER_CHOICE_TABLE} (workspace_id, lead_ref, chosen_at);
    CREATE TRIGGER IF NOT EXISTS claim_tier_choice_no_update
      BEFORE UPDATE ON ${CLAIM_TIER_CHOICE_TABLE}
      BEGIN SELECT RAISE(ABORT, 'claim_tier_choice_append_only'); END;
    CREATE TRIGGER IF NOT EXISTS claim_tier_choice_no_delete
      BEFORE DELETE ON ${CLAIM_TIER_CHOICE_TABLE}
      BEGIN SELECT RAISE(ABORT, 'claim_tier_choice_append_only'); END;

    CREATE TABLE IF NOT EXISTS ${CLAIM_ASSISTANCE_TABLE} (
      workspace_id TEXT NOT NULL,
      assistance_id TEXT NOT NULL,
      lead_ref TEXT NOT NULL,
      requested_at TEXT NOT NULL,
      claim_ref TEXT,
      recorded_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, assistance_id)
    );
    CREATE INDEX IF NOT EXISTS claim_assistance_by_lead
      ON ${CLAIM_ASSISTANCE_TABLE} (workspace_id, lead_ref, requested_at);
    CREATE TRIGGER IF NOT EXISTS claim_assistance_no_update
      BEFORE UPDATE ON ${CLAIM_ASSISTANCE_TABLE}
      BEGIN SELECT RAISE(ABORT, 'claim_assistance_append_only'); END;
    CREATE TRIGGER IF NOT EXISTS claim_assistance_no_delete
      BEFORE DELETE ON ${CLAIM_ASSISTANCE_TABLE}
      BEGIN SELECT RAISE(ABORT, 'claim_assistance_append_only'); END;
  `);
}

/** A stable id for an identical tier choice, so a retry appends nothing twice. */
export function tierChoiceId(choice) {
  // The choice is already validated; the id is derived from its immutable
  // fields rather than generated, so the same act replayed is the same row.
  return `tch_${choice.workspace_id}:${choice.lead_ref}:${choice.tier}:${choice.chosen_at}`;
}
