// The claim origin's own pages around the CTA: the landing page, the code
// entry page and the short message pages for every refusal. Pure HTML, the
// claim chrome anchor, the shared inline style; no script, image, form that
// leaves the origin, tracking element or external URL.

import { CLAIM_CHROME_ID } from '../../../../src/origin/origin-separation-rules.mjs';
import { PAGE_STYLE } from '../serve-claim/claim-chrome.mjs';

export const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

function layout(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(title)}</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<main id="${CLAIM_CHROME_ID}">
${body}
</main>
</body>
</html>
`;
}

/** A heading, one or two plain sentences, and at most one same-origin link. */
export function messagePage({ title, text, tone = 'notice', link = null }) {
  const action = link ? `\n    <p><a class="button" href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></p>` : '';
  return layout(title, `  <section class="${tone === 'error' ? 'error' : 'notice'}">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(text)}</p>${action}
  </section>`);
}

export function landingPage() {
  return messagePage({
    title: 'Claim your website',
    text: 'To claim the website made for your business, open the claim link in the email we sent you. You will need the 6-digit code from the same email.',
  });
}

/** The sign-in step: the business name and one field, the code from the email. */
export function codePage({ businessName, action, error = null }) {
  const problem = error ? `\n    <p class="error" role="alert">${escapeHtml(error)}</p>` : '';
  return layout(`Claim your website — ${businessName || 'sign in'}`, `  <header>
    <h1>Claim your completed website</h1>
    ${businessName ? `<p class="business">${escapeHtml(businessName)}</p>` : ''}
  </header>
  <section aria-labelledby="code-heading">
    <h2 id="code-heading">Enter your code</h2>
    <p>We sent a 6-digit code to your business email with this link. Entering it shows that you control that email, so the website goes to the right owner.</p>${problem}
    <form method="post" action="${escapeHtml(action)}" class="owner-code">
      <p><label for="code">Code</label><br>
      <input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" required></p>
      <p><button type="submit">Continue</button></p>
    </form>
    <p>The claim is free. You will not be asked to pay or to call anyone to get your website files.</p>
  </section>`);
}

const TIER_NAMES = Object.freeze({ free: 'the free claim', guided: 'Guided launch', done_for_you: 'Professional launch' });

/** The page a browser form post gets back from the CTA surface. */
export function actResultPage({ act, status, body }) {
  const back = { href: '/claim', label: 'Back to your claim' };
  if (status === 200 || status === 201) {
    if (act === 'tier-choice') {
      const tier = body?.choice?.tier;
      return messagePage({
        title: 'Your choice is saved',
        text: `You chose ${TIER_NAMES[tier] ?? 'an offer'}. Your website ZIP stays free to download either way.`,
        link: back,
      });
    }
    return messagePage({
      title: 'Your request for help is in',
      text: 'The team will reply to your business email. Asking for help does not change your claim or your free download.',
      link: back,
    });
  }
  return refusalPage(status, body?.error);
}

/** One plain page for every refusal the claim origin can meet. */
export function refusalPage(status, error) {
  const again = 'Open the claim link from your email again. If it was already used, reply to that email to ask for a new link.';
  switch (error) {
    case 'claim_session_required':
      return messagePage({ title: 'Please sign in again', text: `Your sign-in has ended. ${again}`, tone: 'error' });
    case 'csrf_invalid':
      return messagePage({ title: 'That form has expired', text: 'Go back to your claim page and try again.', tone: 'error', link: { href: '/claim', label: 'Back to your claim' } });
    case 'claim_expired':
    case 'claim_revoked':
      return messagePage({ title: 'This claim has ended', text: `Claims stay open for a limited time. ${again}`, tone: 'error' });
    case 'entry_not_found':
      return messagePage({ title: 'This link does not work', text: 'Check that you opened the whole link from the email. If it still does not work, reply to that email to ask for a new link.', tone: 'error' });
    case 'entry_already_used':
    case 'challenge_already_used':
      return messagePage({ title: 'This link was already used', text: 'Each claim link signs in once. Reply to the email to ask for a new link.', tone: 'error' });
    case 'entry_expired':
    case 'challenge_expired':
      return messagePage({ title: 'This link has expired', text: 'Reply to the email to ask for a new link.', tone: 'error' });
    case 'challenge_locked':
      return messagePage({ title: 'Too many wrong codes', text: 'For your safety this link is now closed. Reply to the email to ask for a new link.', tone: 'error' });
    default:
      return messagePage({
        title: 'Something went wrong',
        text: status >= 500
          ? 'We could not reach the claim service just now. Please try again in a few minutes.'
          : 'We could not finish this step. Please go back and try again, or reply to the email for help.',
        tone: 'error',
      });
  }
}
