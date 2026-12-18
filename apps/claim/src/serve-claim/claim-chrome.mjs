// The claim chrome's CTA page (M4 workstream A).
//
// docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §6: the claim chrome
// is served only by the authenticated claim origin, anchored
// `claim-portal-chrome`, never by the untrusted preview origin. This module
// renders that chrome from the composed CTA the API produced. It adds no
// price and no tier: the offers, route, preselection and controls are the
// contract's projection, and every one of them is re-validated through
// `composeClaimCta` before a byte is rendered, so a paywalled route or a
// preselected paid tier cannot be displayed even if a caller hands one in.
//
// The page carries two controls, never one: a tier-choice form per offer and
// a separate assistance form. The assistance form posts no tier and no
// contact channel; the tier forms post no note. The separation is structural
// in the markup, not just wording.
//
// Pure: no filesystem, no network, no clock. The surface that owns sessions,
// CSRF and the API calls lives in surface.mjs.

import {
  CLAIM_CHROME_ID,
} from '../../../../src/origin/origin-separation-rules.mjs';
import {
  CLAIM_TIERS,
  composeClaimCta,
} from '../../../../src/claim/claim-cta-rules.mjs';

const TIER_LABELS = Object.freeze({
  free: 'Free — $0 ZIP ownership',
  guided: 'Guided launch',
  done_for_you: 'Professional launch',
});

const STEP_LABELS = Object.freeze({
  owner_verification: 'Verify that you own this business',
  tier_choice: 'Choose the offer that is right for you',
  zip_download: 'Download your website ZIP',
  lo_handoff: 'Open in Launch &amp; Own (optional)',
});

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const money = (value) => (value === 0 ? '$0' : `$${value}`);

// Inline, self-contained styling (the CSP allows inline style and nothing
// else): readable on a phone, no web font, image or external asset.
export const PAGE_STYLE = [
  'body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1d2433;background:#f6f7f9}',
  'main{max-width:40rem;margin:0 auto;padding:1.5rem 1rem 3rem}',
  'h1{font-size:1.6rem;line-height:1.25;margin:.5rem 0}',
  'h2{font-size:1.15rem;margin:0 0 .5rem}',
  'section,header{background:#fff;border:1px solid #dde1e8;border-radius:10px;padding:1rem 1.1rem;margin:1rem 0}',
  'ul,ol{padding-left:1.2rem}',
  '.business{font-weight:600;margin:0}',
  '.offer{list-style:none;margin:0 0 .75rem;padding:.75rem;border:1px solid #dde1e8;border-radius:8px}',
  '.offer h3{margin:0 0 .25rem;font-size:1rem}',
  'button,a[download],.button{display:inline-block;font:inherit;padding:.55rem 1rem;border-radius:8px;border:1px solid #1d4ed8;background:#1d4ed8;color:#fff;text-decoration:none;cursor:pointer}',
  '.sign-out button,.assistance-request button{background:#fff;color:#1d4ed8}',
  'input[type=text]{font:inherit;font-size:1.3rem;letter-spacing:.2em;padding:.5rem;width:9ch;border:1px solid #9aa3b2;border-radius:8px}',
  '.notice{border-left:4px solid #1d4ed8}',
  '.error{border-left:4px solid #b42318}',
].join('');

/**
 * Validate an externally composed CTA against the frozen contract before it
 * is rendered. Returns `{ ok: true, cta }` or `{ ok: false, refusal }`.
 */
export function validateClaimCta(cta) {
  if (!cta || typeof cta !== 'object' || Array.isArray(cta)) {
    return { ok: false, refusal: 'claim_cta_malformed' };
  }
  if (cta.kind !== 'claim-cta') return { ok: false, refusal: 'claim_cta_malformed' };
  if (cta.chrome_id !== CLAIM_CHROME_ID) return { ok: false, refusal: 'chrome_crossed_origins' };
  const offerSet = {
    schema_version: 1,
    kind: 'claim-offer-set',
    workspace_id: cta.workspace_id,
    lead_ref: cta.lead_ref,
    pricing_config_version: cta.pricing_config_version,
    artifact_id: cta.artifact_id,
    bundle_sha256: cta.bundle_sha256,
    offers: cta.offers,
  };
  const freeRoute = Array.isArray(cta.free_route)
    ? { tier: 'free', steps: cta.free_route }
    : null;
  const composed = composeClaimCta({
    offer_set: offerSet,
    free_route: freeRoute,
    preselected_tier: cta.preselected_tier ?? null,
    controls: cta.controls,
  });
  if (!composed.ok) return { ok: false, refusal: composed.refusal };
  return { ok: true, cta: composed.cta };
}

function renderTierForm(offer, { actionPrefix, csrfToken }) {
  const tier = offer.tier;
  const selected = tier === 'free' ? ' data-preselected="true"' : '';
  const priceLine = offer.introductory === true
    ? `<span class="offer-price">${money(offer.price_usd)} introductory</span>
        <span class="offer-standard-price">standard ${money(offer.standard_price_usd)}</span>`
    : `<span class="offer-price">${money(offer.price_usd)}</span>`;
  return `<li class="offer offer-${escapeHtml(tier)}"${selected} data-tier="${escapeHtml(tier)}">
      <form method="post" action="${escapeHtml(`${actionPrefix}/tier-choice`)}" class="tier-choice" data-tier="${escapeHtml(tier)}"${selected}>
        <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">
        <input type="hidden" name="tier" value="${escapeHtml(tier)}">
        <h3>${escapeHtml(TIER_LABELS[tier] ?? tier)}</h3>
        <p>${priceLine}</p>
        <p>${escapeHtml(offer.statement)}</p>
        <button type="submit">Choose ${escapeHtml(TIER_LABELS[tier] ?? tier)}</button>
      </form>
    </li>`;
}

/**
 * Render the claim CTA page. Returns `{ ok: true, html }` or
 * `{ ok: false, refusal }`; a refused CTA renders nothing.
 *
 * `actionPrefix` is the claim origin's own path prefix (`/claim` by default);
 * `csrfToken` is the session-bound token the surface verified. No form action
 * leaves the origin, no script or tracking element is emitted, and no preview
 * chrome anchor appears.
 */
export function renderClaimCta(cta, {
  actionPrefix = '/claim',
  csrfToken = '',
  businessName = '',
  downloadPath = null,
  signOutPath = null,
} = {}) {
  const verdict = validateClaimCta(cta);
  if (!verdict.ok) return verdict;
  const page = verdict.cta;
  const offers = page.offers
    .slice()
    .sort((left, right) => CLAIM_TIERS.indexOf(left.tier) - CLAIM_TIERS.indexOf(right.tier))
    .map((offer) => renderTierForm(offer, { actionPrefix, csrfToken }))
    .join('\n');
  const steps = page.free_route
    .map((step) => `<li data-step="${escapeHtml(step.kind)}">${STEP_LABELS[step.kind] ?? escapeHtml(step.kind)}</li>`)
    .join('\n');
  const freeOffer = page.offers.find((offer) => offer.tier === 'free');
  const titleName = businessName || page.lead_ref;
  // The download is a plain same-origin link: the claim origin streams the
  // bound ZIP for this session's claim, so the page names no artifact path,
  // digest query or API address.
  const download = downloadPath
    ? `
  <section id="claim-download" aria-labelledby="claim-download-heading">
    <h2 id="claim-download-heading">Download your website</h2>
    <p>The ZIP holds every file of the website shown in your preview. It is yours to keep, change and host anywhere.</p>
    <p><a href="${escapeHtml(downloadPath)}" download>Download the website ZIP</a></p>
  </section>
`
    : '';
  const signOut = signOutPath
    ? `
  <footer>
    <form method="post" action="${escapeHtml(signOutPath)}" class="sign-out">
      <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">
      <button type="submit">Sign out</button>
    </form>
  </footer>
`
    : '';
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Claim your website — ${escapeHtml(titleName)}</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<main id="${CLAIM_CHROME_ID}" data-workspace="${escapeHtml(page.workspace_id)}" data-artifact="${escapeHtml(page.artifact_id)}" data-bundle-sha256="${escapeHtml(page.bundle_sha256)}" data-pricing-config-version="${escapeHtml(page.pricing_config_version)}">
  <header>
    <h1>Claim your completed website</h1>
    ${businessName ? `<p class="business">${escapeHtml(businessName)}</p>` : ''}
    <p>This is the owner claim portal. It is separate from the public preview and asks for no payment and no call to deliver your website ZIP.</p>
  </header>

${download}
  <section id="claim-offers" aria-labelledby="claim-offers-heading">
    <h2 id="claim-offers-heading">Choose one offer</h2>
    <p>Every offer includes the same completed website ZIP. The free claim is first and is never gated.</p>
    <ul>
${offers}
    </ul>
  </section>

  <section id="free-route" aria-labelledby="free-route-heading">
    <h2 id="free-route-heading">The free claim route</h2>
    <ol>
${steps}
    </ol>
    <p>${escapeHtml(freeOffer?.statement ?? '')}</p>
  </section>

  <section aria-labelledby="assistance-heading">
    <h2 id="assistance-heading">Ask for help</h2>
    <p>This is a separate request, not part of your claim. Asking for help does not choose a tier, does not change a price and does not gate your website ZIP.</p>
    <form id="assistance-request" method="post" action="${escapeHtml(`${actionPrefix}/assistance`)}" class="assistance-request">
      <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">
      <button type="submit">Ask for help with my claim or launch</button>
    </form>
  </section>
${signOut}</main>
</body>
</html>
`;
  return { ok: true, html };
}
