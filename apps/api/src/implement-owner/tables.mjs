// Table names for the owner-verification and claim-binding slice. Kept in one
// module so schema.mjs, the store and the tests cannot drift.

export const VERIFICATION_TABLE = 'owner_verification_record';
export const CHALLENGE_TABLE = 'owner_verification_challenge';
export const CLAIM_TABLE = 'claim_record';
