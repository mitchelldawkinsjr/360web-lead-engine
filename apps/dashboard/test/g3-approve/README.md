# G3 approval tests (dashboard)

Regression suite for the dashboard half of the G3 approve / reject /
regenerate flow. A recording stub API stands in for the real service, and the
real dashboard `createApp` is mounted with the slice exactly as the wiring
stream will mount it. Tests assert what the dashboard sends and what it
renders, including the session reviewer and the one-call/no-retry rule.

Run with `npm --prefix apps/dashboard test`, or directly:

```bash
node --test test/g3-approve/*.test.mjs
```

Coverage highlights:

- the pending queue shows open versions and never a rejected one;
- an open draft offers approve/reject/regenerate and a preview link, with no
  contact or publish control;
- a rejected version offers no approve control and no contact path;
- a decision relays exactly one record and the signed-in operator is the
  reviewer (a form `reviewer=automation` is ignored);
- cross-origin, origin-less, unauthenticated and reason-less posts never reach
  the API;
- an API refusal becomes one notice and is not retried;
- preview bytes are proxied with `nosniff` and a sandbox CSP.
