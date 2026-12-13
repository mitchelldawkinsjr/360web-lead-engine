# Preview activity events — origin slice (M3)

The untrusted preview origin's half
of [preview activity events](../../../../docs/contracts/PREVIEW-ACTIVITY-EVENTS.md):
the minimized request log that is the only signal a visit produces (§3), and the
transparent, text-only notice injected into every served concept page (§5).

Everything here runs on the public origin, so the module deliberately has:

- **no network route** — no `fetch`, no `http`/`https` client, no call to the
  API (origin separation §2: the origin's egress is the artifact store's);
- **no credential** — no bearer token, no cookie, no `process.env` read; the
  deployment passes its log directory in;
- **no logic beyond the log line and the notice** — classification is the
  control plane's job.

## The request log

```js
appendActivityLog({ at, method, token, path, status, user_agent }, { dir });
```

One NDJSON line per request, in `dir/requests.ndjson`, holding **exactly** the
contract's six fields. Anything else a request exposes (address, referrer,
cookie, session id, extra headers) is dropped at the door: it has no field to
live in, and a test asserts it. The declared user agent is written because the
control plane's bot filter reads it; it never persists into an event.

The log is bounded (`ACTIVITY_LOG_MAX_ENTRIES`, default 500): the newest window
survives and older serves age out (the retention bound the activity contract
left open, point 2). A request without an instant, method or token is not
written — it could not have been a served preview.

The control plane's collector
([`apps/api/src/implement-preview/collector.mjs`](../../../api/src/implement-preview/collector.mjs))
reads this window and ships it out-of-band. Re-shipping an overlapping window is
safe: the API dedupes on the deterministic event id.

## The notice

```js
composeServedPage(html, { business_name });
```

Composes the preview contract's own wrap (robots meta, the unofficial banner as
the first content in `<body>`) with the activity contract's canonical notice
directly after the banner, then requires the result to pass both contracts'
checks — notice present/visible/worded/text-only, and the served-page rules for
banner, robots, forms and payments. If either refuses, nothing is served rather
than a page whose disclosure did not land.

The one safe failure (`refusedPreview()`) is returned untouched: no banner, no
notice, no business name, no reason — nothing is being previewed, and every
refusal stays indistinguishable (preview links §4).

## Wiring (stream G)

The preview `createApp` serve path records each request through
`appendActivityLog` with the deployment's log directory, and sends
`composeServedPage(...).html` instead of the raw file. The log directory and the
collector's API base URL / `ingest` token are deployment configuration; they
belong in `apps/preview/src/config.mjs` and the control plane's own config, not
in this module.

## Tests

`node --test 'apps/preview/test/implement-preview/**/*.test.mjs'` — the six-field log line and
its refusals, the hard retention bound, the canonical notice after the banner
with all chrome checks passing, the safe failure carrying neither, and a source
assertion that the origin module opens no route and holds no credential.
