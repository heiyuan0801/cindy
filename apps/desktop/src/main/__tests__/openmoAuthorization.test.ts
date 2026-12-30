import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createOpenMoAuthorization } from '../openmoAuthorization';

const id = 'Z'.repeat(42) + 'Q';
const grant = 'omd_' + 'A'.repeat(43);
const ticket = { request_id: id, user_code: 'M7AY-D6NR', expires_in: 300 };
const profile = { id: 5, email: 'example@example.org', username: 'Demo', balance: 0 };
const ok = (data: unknown) => Response.json({ code: 0, data });
function setup() {
  const open = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined);
  const focus = vi.fn();
  let stored: string | null = null;
  const write = vi.fn((value: string | null) => { stored = value; });
  const request = vi.fn<typeof fetch>();
  const handle = createOpenMoAuthorization({ fetch: request, open, focus, read: () => stored, write });
  return { request, open, focus, handle, write };
}

describe('OpenMo browser handoff', () => {
  it('keeps the verifier in the main process and opens only the fixed authorization page', async () => {
    const { request, handle, open, write, focus } = setup();
    request.mockResolvedValueOnce(ok({ ...ticket, url: 'https://untrusted.invalid' }))
      .mockResolvedValueOnce(ok({ status: 'pending' }))
      .mockResolvedValueOnce(ok({ status: 'approved', token: grant, user: profile }))
      .mockResolvedValueOnce(ok(profile))
      .mockResolvedValueOnce(ok({}));
    const started = await handle('start');
    const url = 'https://openmo.dev/desktop/authorize?request_id=' + id;
    expect(started).toMatchObject({ status: 'pending', userCode: ticket.user_code, url });
    expect(open).not.toHaveBeenCalled();
    await handle('open');
    expect(open).toHaveBeenCalledWith(url);
    expect(await handle('poll')).toEqual(started);
    const result = await handle('poll');
    const readBody = (i: number) => JSON.parse(String(request.mock.calls[i][1]?.body));
    const { verifier } = readBody(2);
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(readBody(0)).toEqual({ challenge: createHash('sha256').update(verifier).digest('base64url') });
    expect(readBody(1)).toEqual({ verifier, request_id: id });
    expect(JSON.stringify([started, result])).not.toContain(verifier);
    expect(JSON.stringify(result)).not.toContain(grant);
    expect(result).toEqual({ status: 'connected', profile: { id: '5', email: profile.email, name: 'Demo', balance: 0 } });
    expect(focus).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledWith(grant);
    expect(await handle('profile')).toEqual(result);
    expect(new Headers(request.mock.calls[3][1]?.headers).get('authorization')).toBe('Bearer ' + grant);
    expect(await handle('disconnect')).toEqual({ status: 'signed-out' });
    expect(write).toHaveBeenLastCalledWith(null);
    for (const [target, init] of request.mock.calls) {
      expect(String(target)).toMatch(/^https:\/\/openmo\.dev\/api\/v1\/auth\/desktop\/(start|exchange|me|logout)$/);
      expect(init).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit' });
    }
  });

  it.each(['denied', 'expired'])('does not store a session after %s', async status => {
    const { request, handle, write } = setup();
    request.mockResolvedValueOnce(ok(ticket)).mockResolvedValueOnce(ok({ status }));
    await handle('start');
    expect(await handle('poll')).toEqual({ status });
    expect(write).not.toHaveBeenCalled();
  });

  it('revokes late approval after cancellation and never brings the app to the foreground', async () => {
    const { request, handle, write, focus } = setup();
    let approve!: (response: Response) => void;
    request.mockResolvedValueOnce(ok(ticket))
      .mockImplementationOnce(() => new Promise(resolve => { approve = resolve; }))
      .mockResolvedValueOnce(ok({}));
    await handle('start');
    const poll = handle('poll');
    await handle('cancel');
    approve(ok({ status: 'approved', token: grant, user: profile }));
    expect(await poll).toEqual({ status: 'cancelled' });
    expect(write).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    expect(request.mock.calls[2][0]).toBe('https://openmo.dev/api/v1/auth/desktop/logout');
  });

  it('does not launch invalid targets or expose links when the website lacks the new endpoints', async () => {
    const { request, handle, open } = setup();
    request.mockResolvedValueOnce(new Response('not deployed', { status: 404 }))
      .mockResolvedValueOnce(ok({ ...ticket, request_id: 'bad&redirect=other' }));
    expect(await handle('start')).toEqual({ status: 'unavailable' });
    expect(await handle('start')).toEqual({ status: 'unavailable' });
    expect(await handle('open')).toEqual({ status: 'expired' });
    expect(open).not.toHaveBeenCalled();
  });
});
