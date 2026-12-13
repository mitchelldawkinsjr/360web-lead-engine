# G3 approve / reject / regenerate (dashboard)

The operator-facing half of the M2 G3 flow. The dashboard calls the API over
HTTP (never imports API code) and relays the signed-in operator as the
decision's `reviewer`.

The wiring stream mounts the slice with one call inside
`apps/dashboard/src/server.mjs`:

```js
registerG3ApproveRoutes({
  add: (method, path, handler) => router.add(method, path, handler),
  api,
  config,
  now,
});
```

## Surfaces

| Method | Path | Behavior |
|---|---|---|
| `GET` | `/artifacts?queue=pending` | open (`draft` / `qa_failed`) versions with template, QA and state |
| `GET` | `/artifact?artifact_id=` | one version: QA evidence, bundle hash, preview link, G3 controls |
| `POST` | `/artifact/decision` | relay exactly one decision to the API |
| `GET` | `/artifact/preview?artifact_id=&path=` | proxy one preview file from the API |

The decision form carries `{ artifact_id, decision, reason, bundle_zip_sha256 }`;
the dashboard adds `decided_at` and the session operator as `reviewer`. A
form-supplied reviewer is ignored. Reject, regenerate and revoke require a
reason at the gate UI as well as in the API.

## Fail-closed operator rules

- A rejected or revoked version shows no approve control and no preview link.
- There is no outreach, send, publish or contact action on any G3 page; G4 is
  a separate gate.
- A cross-origin or origin-less POST is refused (`403`) before the API is
  called (Basic auth rides along on cross-site form posts, so the origin check
  is the CSRF guard).
- An API refusal is shown once as a notice on the detail page; it is never
  retried.
- The preview proxy passes bytes with `nosniff` and a sandbox CSP, so a
  delivered page never runs on the dashboard origin.
