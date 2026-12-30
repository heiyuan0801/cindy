// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  vi.stubGlobal('__OPENMO_DESKTOP__', true);
  return {
    authUser: vi.fn(),
    requestPublicGroup: vi.fn(),
    useMyIssues: vi.fn(),
    useLogUploadSettings: vi.fn(),
    writeText: vi.fn(),
    openExternal: vi.fn(),
    uploadLogsNow: vi.fn(),
    toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
  };
});

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/i18n', () => ({ default: { t: (key: string) => key } }));
vi.mock('@/components/layout/ContentHeader', () => ({ useIsContentHeaderHidden: () => true }));
vi.mock('@/contexts/AuthContext', () => ({ useOptionalAuthUser: mocks.authUser }));
vi.mock('@/contexts/dataOwnerGeneration', () => ({ getDataOwnerGeneration: () => ({ dataOwnerId: 'owner' }) }));
vi.mock('@/features/bots/chatInviteQueue', () => ({ requestPublicGroup: mocks.requestPublicGroup }));
vi.mock('@/features/cc-agent/GithubConnectButton', () => ({}));
vi.mock('@/features/cc-agent/useRegisterCCAgentSidebar', () => ({ useRegisterCCAgentSidebar: () => undefined }));
vi.mock('@/features/issue-tracker/hooks/useMyIssues', () => ({ useMyIssues: mocks.useMyIssues }));
vi.mock('@/features/issue-tracker/lib/startIssueChat', () => ({}));
vi.mock('@/hooks/useLogUploadSettings', () => ({ useLogUploadSettings: mocks.useLogUploadSettings }));
vi.mock('@/lib/toast', () => ({ toast: mocks.toast }));

import { HelpSection } from '@/components/settings/HelpSection';
import { helpSettings } from '@/components/settings/HelpSection.settings-search';
import { UploadLogsActionRow, UploadLogsRow } from '@/components/log-support/LogSupportActions';
import { IssueTrackerFeatureLayout } from '@/features/issue-tracker/IssueTrackerFeatureLayout';
import { OpenMoFeedback } from '@/features/issue-tracker/OpenMoFeedback';
import { installGithubStarPrompt, showGithubStarPrompt } from '@/lib/githubStarPrompt';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.openExternal.mockResolvedValue({ success: true });
  mocks.writeText.mockResolvedValue(undefined);
  vi.stubGlobal('electronAPI', { openExternal: mocks.openExternal, uploadLogsNow: mocks.uploadLogsNow });
  vi.stubGlobal('navigator', { clipboard: { writeText: mocks.writeText } });
});

afterEach(cleanup);
afterAll(() => { vi.unstubAllGlobals(); });

const button = (name: string) => screen.getByRole('button', { name });

describe('OpenMo support', () => {
  it.each([null, { id: 'openmo-user' }])('uses official Help links for user %j', user => {
    mocks.authUser.mockReturnValue(user);
    render(<HelpSection onAskHelp={vi.fn()} />);
    expect(helpSettings.communityTitle.titleKey).toBe('openmo.support');
    expect(screen.queryByText('settings.help.joinCommunity')).toBeNull();
    fireEvent.click(button('openmo.docs'));
    fireEvent.click(button('openmo.support'));
    expect(mocks.openExternal.mock.calls).toEqual([['https://openmo.dev/docs'], ['https://openmo.dev/support']]);
    expect(mocks.requestPublicGroup).not.toHaveBeenCalled();
  });

  it('never offers uploads in startup dialogs or settings, including with existing consent', () => {
    const upload = { uploading: false, uploadCode: 'previous-code', handleUpload: vi.fn() };
    const row = render(<UploadLogsActionRow presentation="dialog" upload={upload} />);
    fireEvent.click(button('openmo.support'));
    row.rerender(<UploadLogsRow />);
    fireEvent.click(button('openmo.tickets'));
    expect(mocks.openExternal.mock.calls).toEqual([['https://openmo.dev/support'], ['https://openmo.dev/tickets']]);
    expect(mocks.useLogUploadSettings).not.toHaveBeenCalled();
    expect(mocks.uploadLogsNow).not.toHaveBeenCalled();
    expect(upload.handleUpload).not.toHaveBeenCalled();
    expect(mocks.requestPublicGroup).not.toHaveBeenCalled();
  });

  it('keeps drafts local, copies only edited text and opens a clean ticket URL', async () => {
    render(<IssueTrackerFeatureLayout />);
    expect(mocks.useMyIssues).not.toHaveBeenCalled();
    const copy = button('openmo.copyFeedback') as HTMLButtonElement;
    expect(copy.disabled).toBe(true);
    const details = 'Private details\nEdited on this device.';
    fireEvent.change(screen.getByRole('textbox'), { target: { value: details } });
    expect(mocks.writeText).not.toHaveBeenCalled();
    expect(mocks.openExternal).not.toHaveBeenCalled();
    fireEvent.click(copy);
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledOnce());
    expect(mocks.writeText).toHaveBeenCalledExactlyOnceWith(details);
    expect(mocks.openExternal).not.toHaveBeenCalled();
    fireEvent.click(button('openmo.tickets'));
    expect(mocks.openExternal).toHaveBeenCalledExactlyOnceWith('https://openmo.dev/tickets');
  });

  it('keeps the /issue draft available when copying or opening the browser fails', async () => {
    mocks.writeText.mockRejectedValueOnce(new Error('clipboard unavailable'));
    mocks.openExternal.mockResolvedValueOnce({ success: false });
    render(<OpenMoFeedback initialText="initial text" />);
    fireEvent.click(button('openmo.copyFeedback'));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('chat.media.copyFailed'));
    expect(mocks.openExternal).not.toHaveBeenCalled();
    fireEvent.click(button('openmo.tickets'));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('settings.about.social.openFailed'));
    expect(screen.getByDisplayValue('initial text')).toBeTruthy();
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it('does not subscribe to activity or display legacy Star prompts', () => {
    const subscribe = vi.fn();
    const stop = installGithubStarPrompt({
      isQuiet: () => true, isEligiblePage: () => true, isEditing: () => false, subscribe,
    });
    showGithubStarPrompt(vi.fn(), () => true)();
    stop();
    expect(subscribe).not.toHaveBeenCalled();
    expect(mocks.toast.info).not.toHaveBeenCalled();
  });
});
