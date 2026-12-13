# M2 acceptance tests (AC-003) — dashboard surface

This directory holds the dashboard's half of the M2 acceptance suite
(workstream H, verification-first): the operator-facing proof of the G3
approve / reject / regenerate flow and of the acceptance line "rejected
output cannot be contacted" (milestone M2). Every test is named with its AC
id, and every fixture is fictional (`AGENTS.md`: no real lead, contact, token
or credential; hosts use the reserved `.invalid` TLD, RFC 2606).

The API's half of the same clause — the decision table, the eligibility
derivation, the preview and ZIP refusals, and the outbound-call proof — lives
in `apps/api/test/m2/` (see its README for the full map). The two suites
compose: the API suite proves the judgment and the bytes; this suite proves
the dashboard relays the human decision and never offers contact on a
rejected version.

The dashboard never imports API code (`.seos/bans.json`:
apps-talk-over-http): it reaches the API over HTTP. So a dashboard test
stands a **recording stub API** in for the real one
(`tests/helpers/m2-fixture.mjs`: `startStubServer`) and asserts what the
dashboard actually sends — path, method, decision record and the session's
reviewer — plus that nothing reaches the API on a refused request.

Run with `npm test` in `apps/dashboard`, or `npm --prefix apps/dashboard
test` from the repo root: `node --test 'test/**/*.test.mjs'`. The CI `Apps`
workflow and the milestone gate run exactly that, so this suite must stay
green. The runtime test lands with a `skip` option naming the M2 dashboard
stream; the implementing stream removes it.

## Declared expectations (pending the dashboard stream)

- **Config knobs** (`loadConfig(env)`): the existing `PORT`, `API_ORIGIN`,
  `API_TOKEN`, `DASHBOARD_USER`, `DASHBOARD_PASSWORD`, plus the session's
  reviewer identity. The dashboard attaches the signed-in operator as the
  decision's `reviewer`; a reviewer field in the form is ignored.
- **Queue**: `GET /artifacts?queue=pending` (default `pending`) renders the
  workspace's `draft` and `qa_failed` versions with template, QA result and a
  link to the detail page. A `rejected` or `revoked` version is not in the
  pending queue.
- **Detail**: `GET /artifact?artifact_id=` renders the version's QA evidence,
  stored `bundle_zip_sha256`, a preview link (an `<a>` whose href names the
  artifact id and whose text says "preview", so G3 reviews the draft before
  deciding), and the G3 controls:
  - `approve` when the QA result is a pass and the state is open;
  - `reject` from an open state, with a required reason;
  - `regenerate` from an open or approved state, with a required reason;
  - no approve control on a `rejected`, `revoked` or QA-failed version;
  - no outreach, send, publish or contact control anywhere on this page.
- **Decision**: `POST /artifact/decision` with
  `{ artifact_id, decision, reason, bundle_zip_sha256 }`, same-origin only,
  relays exactly one request to
  `POST {API_ORIGIN}/v1/artifacts/{artifact_id}/decisions` with
  `{ decision, reviewer: <session operator>, reason, bundle_zip_sha256 }`,
  and redirects back to the detail page with the API's outcome or refusal
  notice. A refused decision is not retried.
- **Refusals**: a sessionless or cross-origin post is refused before the API
  is called; the API's own `409` codes are shown as notices, not swallowed.

## Adversarial cases

- a rejected version's detail page offers no approve action and no contact
  path;
- a form-supplied `reviewer=automation` is ignored; the session operator is
  the recorded reviewer;
- a cross-origin or origin-less decision post never reaches the API;
- an unauthenticated queue/detail/decision request is refused and never
  reaches the API;
- an API refusal (`already_decided`) produces one notice and exactly one API
  call, not a retry.

## Shared helpers

See `apps/api/test/m2/README.md` for the full list. The dashboard suite uses
`tests/helpers/m2-fixture.mjs` (`startStubServer`, the fictional artifact ids
and the decision builder) and the existing dashboard config shape.
