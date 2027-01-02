// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OpenMoSubmissions } from '../OpenMoSubmissions';
import { canLookupMarketSkill } from '../lib/marketLookup';
import type { OpenMoSubmissionBridge } from '../../../../shared/openmoSubmissions';

const state = vi.hoisted(() => ({ account: '11', confirm: vi.fn(async () => true) }));
vi.mock('@cindy/maker-shared/brand-identity', async original => ({
  ...await original<typeof import('@cindy/maker-shared/brand-identity')>(), IS_OPENMO_DESKTOP: true,
}));
vi.mock('@/hooks/useOpenMoAccount', () => ({
  useOpenMoAccount: () => ({ profile: state.account ? { id: state.account } : null, busy: false }),
}));
vi.mock('@/components/ui/confirm-dialog-provider', () => ({ useConfirmDialog: () => ({ confirm: state.confirm }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const row = { id: 'foo', slug: 'community-a', version: '1.0.0', displayName: 'Private draft', status: 'pending_review' as const };
const api = vi.fn<OpenMoSubmissionBridge>();
const title = 'skillhub.community.title';
beforeEach(() => {
  state.account = '11';
  state.confirm.mockClear();
  api.mockReset().mockImplementation(async r => ({ status: 'ok', items: r.action === 'mine' || r.action === 'submit' ? [row] : [] }));
  vi.stubGlobal('electronAPI', { openMoSkillSubmission: api });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('hides submission controls when signed out or no service is available', async () => {
  state.account = '';
  const view = render(<OpenMoSubmissions />);
  expect(api).not.toHaveBeenCalled();
  api.mockResolvedValueOnce({ status: 'unavailable' });
  state.account = '12';
  await act(async () => view.rerender(<OpenMoSubmissions />));
  expect(screen.queryByText(title)).toBeNull();
  expect(api).toHaveBeenCalledExactlyOnceWith({ action: 'available', account: '12' });
});

it('requires explicit permission, handles pending review and clears personal data on account changes', async () => {
  const view = render(<OpenMoSubmissions />);
  fireEvent.click(await screen.findByText(title));
  expect(await screen.findByText(row.displayName)).toBeTruthy();
  fireEvent.click(screen.getByText('skillhub.community.create'));
  const fields = screen.getAllByRole('textbox');
  for (const [i, value] of ['a', 'Name', '1.0.0', 'Summary', 'Private instructions'].entries()) {
    fireEvent.change(fields[i]!, { target: { value } });
  }
  const button = screen.getByText('skillhub.community.submit').closest('button')!;
  expect(button.disabled).toBe(true);
  expect(api).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('checkbox'));
  expect(button.disabled).toBe(false);
  api.mockResolvedValueOnce({ status: 'ok', items: [{ ...row, id: 'second', displayName: 'Name' }] });
  fireEvent.click(button);
  await waitFor(() => expect(screen.getAllByText('skillhub.detail.reviewing')).toHaveLength(2));
  expect(api).toHaveBeenLastCalledWith({ account: '11', action: 'submit', skill: {
    slug: 'community-a', displayName: 'Name', version: '1.0.0', category: 'office', description: 'Summary',
    instructions: 'Private instructions', license: 'Apache-2.0',
  } });
  state.account = '13';
  view.rerender(<OpenMoSubmissions />);
  expect(screen.queryByText(row.displayName)).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(await screen.findByText(title)).toBeTruthy();
  expect(api).toHaveBeenLastCalledWith({ account: '13', action: 'available' });
});

it('does not withdraw under a different account after a stale confirmation', async () => {
  let resolve!: (answer: boolean) => void;
  state.confirm.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const view = render(<OpenMoSubmissions />);
  fireEvent.click(await screen.findByText(title));
  fireEvent.click(await screen.findByText('skillhub.community.withdraw'));
  expect(state.confirm).toHaveBeenCalledOnce();
  state.account = '';
  view.rerender(<OpenMoSubmissions />);
  await act(async () => resolve(true));
  expect(api.mock.calls.some(([r]) => r.action === 'withdraw')).toBe(false);
});

it('only queries registered public market installations, even for local names matching a public prefix', () => {
  const installed = { name: 'local-id', registrySkillName: 'community-notes',
    registryEntry: { origin: 'installed', catalogScope: 'market' } } as SkillhubSkill;
  expect(canLookupMarketSkill(installed)).toBe(true);
  for (const entry of [undefined, { origin: 'imported', catalogScope: 'market' }, { origin: 'installed', catalogScope: 'team' }]) {
    expect(canLookupMarketSkill({ ...installed, registryEntry: entry } as SkillhubSkill)).toBe(false);
  }
  expect(canLookupMarketSkill({ ...installed, registrySkillName: 'private-name' })).toBe(false);
});
