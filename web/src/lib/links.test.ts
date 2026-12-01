import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CONTACT_EMAIL, SITE_CREDITS, SUPPORT_URL } from './links.ts';

describe('site credits', () => {
  it('links Contact to the project mailbox', () => {
    assert.equal(CONTACT_EMAIL, 'hello@ceqamap.org');
    const contact = SITE_CREDITS.find((c) => c.includes('>Contact<'));
    assert.ok(contact);
    assert.ok(contact.includes(`href="mailto:${CONTACT_EMAIL}"`));
  });
  it('opens the support page in a new tab without leaking the opener', () => {
    assert.equal(SUPPORT_URL, 'https://ko-fi.com/ceqamap');
    const support = SITE_CREDITS.find((c) => c.includes('>Support CEQA Map<'));
    assert.ok(support);
    assert.ok(support.includes(`href="${SUPPORT_URL}"`));
    assert.ok(support.includes('target="_blank"'));
    assert.ok(support.includes('rel="noopener"'));
  });
});
