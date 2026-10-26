import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MailMessage } from '../src/mailer';
import { startTestApp, type Client, type TestApp } from './harness';

const sent: MailMessage[] = [];
let failing = false;
let t: TestApp;
let alice: Client;

beforeAll(async () => {
  t = await startTestApp(
    undefined,
    {},
    {
      mailer: {
        async send(message) {
          if (failing) throw new Error('smtp down');
          sent.push(message);
        },
      },
    },
  );
  alice = await t.newUser('alice');
});
afterAll(() => t.close());

describe('email delivery', () => {
  it('mails an instance invite bound to an address and still returns the link', async () => {
    const made = await t.admin.post('/api/v1/admin/invites', { email: 'new@example.com' });
    expect(made.status).toBe(201);
    expect(made.body.emailed).toBe(true);
    expect(sent.at(-1)).toMatchObject({ to: 'new@example.com' });
    expect(sent.at(-1)!.text).toContain(made.body.url);
  });

  it('does not mail an invite without an address', async () => {
    const before = sent.length;
    const made = await t.admin.post('/api/v1/admin/invites', {});
    expect(made.body.emailed).toBe(false);
    expect(sent).toHaveLength(before);
  });

  it('mails a group invite with the group name', async () => {
    const group = (await alice.post('/api/v1/groups', { name: 'Flat' })).body;
    const made = await alice.post(`/api/v1/groups/${group.id}/invites`, {
      role: 'editor',
      email: 'friend@example.com',
    });
    expect(made.status).toBe(201);
    expect(made.body.emailed).toBe(true);
    expect(sent.at(-1)!.subject).toContain('Flat');
    expect(sent.at(-1)!.text).toContain(made.body.url);
  });

  it('sends reset links only to real addresses', async () => {
    const before = sent.length;
    // Users created without an email have a placeholder that cannot receive mail.
    const placeholder = await t.admin.post(`/api/v1/admin/users/${alice.userId}/password-reset`);
    expect(placeholder.body.emailed).toBe(false);
    expect(sent).toHaveLength(before);

    const created = await t.admin.post('/api/v1/admin/users', {
      username: 'carol',
      password: 'password-123',
      email: 'carol@example.com',
    });
    const reset = await t.admin.post(`/api/v1/admin/users/${created.body.id}/password-reset`);
    expect(reset.body.emailed).toBe(true);
    expect(sent.at(-1)).toMatchObject({ to: 'carol@example.com' });
    expect(sent.at(-1)!.text).toContain(reset.body.url);
  });

  it('keeps working when the mail server fails', async () => {
    failing = true;
    try {
      const made = await t.admin.post('/api/v1/admin/invites', { email: 'x@example.com' });
      expect(made.status).toBe(201);
      expect(made.body).toMatchObject({ emailed: false });
      expect(made.body.url).toContain('/invite/');
    } finally {
      failing = false;
    }
  });
});
