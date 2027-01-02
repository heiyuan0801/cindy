// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RemoteSection } from '../RemoteSection';

const { t } = vi.hoisted(() => ({ t: (key: string) => key }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t }) }));
vi.mock('@cindy/maker-shared/brand-identity', async original => ({
  ...await original<typeof import('@cindy/maker-shared/brand-identity')>(),
  IS_OPENMO_DESKTOP: true,
}));
vi.mock('../RemoteHostDetail', () => ({ RemoteHostDetail: () => null }));

const link = 'cloudCoding.sshGuide.link';
const title = 'cloudCoding.sshGuide.title';

async function mount(hostClientMode = false) {
  const remoteSsh = {
    list: vi.fn(async () => ({ hosts: [] })),
    listLocalKeys: vi.fn(async () => ({ keys: [] })),
    onStatusChanged: () => () => {},
    add: vi.fn(),
    connect: vi.fn(),
    codespaces: vi.fn(),
  };
  vi.stubGlobal('electronAPI', { remoteSsh, hostClientMode });
  await act(async () => { render(<RemoteSection showTitle={false} />); });
  return remoteSsh;
}

function openGuide() {
  fireEvent.click(screen.getByRole('button', { name: link }));
  return within(screen.getByRole('dialog', { name: title }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows connection, troubleshooting and phone steps without contacting a server or reading keys', async () => {
  const api = await mount();
  const trigger = screen.getByRole('button', { name: link });
  const guide = openGuide();
  expect(guide.getAllByRole('listitem')).toHaveLength(4);
  expect(guide.getByText('example.com')).toBeTruthy();
  for (const topic of ['help', 'phone']) {
    fireEvent.click(guide.getByText('cloudCoding.sshGuide.' + topic + 'Title'));
    expect(guide.getByText('cloudCoding.sshGuide.' + topic).closest('details')?.open).toBe(true);
  }
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api.add).not.toHaveBeenCalled();
  expect(api.connect).not.toHaveBeenCalled();
  expect(api.listLocalKeys).not.toHaveBeenCalled();
  expect(api.codespaces).not.toHaveBeenCalled();
});

it('opens the existing host form and returns to the same unsaved values without submitting', async () => {
  const api = await mount();
  fireEvent.click(openGuide().getByRole('button', { name: 'settings.remote.add.title' }));
  const alias = screen.getByLabelText('settings.remote.add.alias') as HTMLInputElement;
  await waitFor(() => expect(document.activeElement).toBe(alias));
  fireEvent.change(alias, { target: { value: 'my-machine' } });
  const hostname = screen.getByLabelText('settings.remote.add.hostname') as HTMLInputElement;
  fireEvent.change(hostname, { target: { value: 'office.example.test' } });
  fireEvent.click(openGuide().getByRole('button', { name: 'cloudCoding.sshGuide.resume' }));
  await waitFor(() => expect(document.activeElement).toBe(alias));
  expect(screen.getByLabelText('settings.remote.add.alias')).toBe(alias);
  expect(alias.value).toBe('my-machine');
  expect(hostname.value).toBe('office.example.test');
  expect(api.add).not.toHaveBeenCalled();
  expect(api.connect).not.toHaveBeenCalled();
});

it('switches to the key manager only on explicit selection', async () => {
  const api = await mount();
  const guide = openGuide();
  expect(api.listLocalKeys).not.toHaveBeenCalled();
  fireEvent.click(guide.getByRole('button', { name: 'settings.remote.button.manageKeys' }));
  await screen.findByRole('dialog', { name: 'settings.remote.keys.title' });
  expect(screen.queryByRole('dialog', { name: title })).toBeNull();
  expect(api.listLocalKeys).toHaveBeenCalledOnce();
  expect(api.add).not.toHaveBeenCalled();
});

it('does not offer the guide or a host form when this client cannot add hosts', async () => {
  await mount(true);
  expect(screen.queryByRole('button', { name: link })).toBeNull();
  expect(screen.queryByRole('button', { name: 'settings.remote.button.add' })).toBeNull();
});
