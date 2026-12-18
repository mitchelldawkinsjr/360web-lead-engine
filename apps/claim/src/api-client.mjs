// The claim origin's only way to the API: HTTP, under its own `claim` service
// token (.seos/bans.json apps-talk-over-http). It never imports API code and
// never forwards the owner's cookie; the API derives the workspace from the
// token and every claim from the stored record.

const TIMEOUT_MS = 10_000;

async function readJson(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: 'claim_api_unavailable' };
  }
}

export function createApiClient({ apiOrigin, apiToken, fetchImpl = globalThis.fetch }) {
  if (!apiOrigin || !apiToken) throw new Error('createApiClient needs apiOrigin and apiToken');
  const headers = { authorization: `Bearer ${apiToken}`, accept: 'application/json' };

  async function call(method, pathname, body) {
    try {
      const response = await fetchImpl(new URL(pathname, apiOrigin), {
        method,
        headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return { status: response.status, body: await readJson(response) };
    } catch {
      return { status: 502, body: { error: 'claim_api_unavailable' } };
    }
  }

  const held = (session) => ({ claim_id: session.claim_id, owner_ref: session.owner_ref });

  return {
    resolveEntry: (entryToken) => call('POST', '/v1/claim-origin/entries/resolve', { entry_token: entryToken }),
    completeEntry: (entryToken, code) => call('POST', '/v1/claim-origin/entries/complete', { entry_token: entryToken, code }),
    readCta: (session) => call('GET', `/v1/claim-origin/cta?${new URLSearchParams(held(session))}`),
    recordTierChoice: (session, choice) => call('POST', '/v1/claim-origin/tier-choice', { ...held(session), choice }),
    recordAssistance: (session, assistance) => call('POST', '/v1/claim-origin/assistance', { ...held(session), assistance }),

    /** The bound ZIP, as a streaming Response, or `{ status, body }` on refusal. */
    async downloadZip(session) {
      const query = new URLSearchParams({
        owner_ref: session.owner_ref,
        artifact_id: session.artifact_id,
        bundle_sha256: session.bundle_sha256,
      });
      try {
        const response = await fetchImpl(new URL(`/v1/claims/${encodeURIComponent(session.claim_id)}/zip?${query}`, apiOrigin), {
          method: 'GET',
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(TIMEOUT_MS * 6),
        });
        if (response.status !== 200) return { status: response.status, body: await readJson(response) };
        return { status: 200, response };
      } catch {
        return { status: 502, body: { error: 'claim_api_unavailable' } };
      }
    },
  };
}
