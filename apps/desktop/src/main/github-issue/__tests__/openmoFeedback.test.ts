import { afterAll, describe, expect, it, vi } from 'vitest';

const ports = vi.hoisted(() => {
  vi.stubGlobal('__OPENMO_DESKTOP__', true);
  return {
    capabilities: vi.fn(() => ({ canUseCindyAccountServices: true })),
    platformRequest: vi.fn(),
    github: vi.fn(),
    logs: vi.fn(),
  };
});

vi.mock('../../appCapabilities', () => ({ getAppCapabilities: ports.capabilities }));
vi.mock('../../serverApiClient.desktop', () => ({ serverApiFetch: ports.platformRequest }));
vi.mock('../cindyGithubGhostDeps', () => ({ buildGithubUserSubmitterDeps: ports.github }));
vi.mock('../../log-upload/collectRuntime', () => ({ collectLogsFromDisk: ports.logs }));
vi.mock('../../appSessionState', () => ({}));
vi.mock('../../authManager', () => ({}));
vi.mock('../../clientEndpointsService', () => ({}));
vi.mock('../submittedIssueLedger', () => ({}));
vi.mock('../myIssuesRuntime', () => ({}));

import { submitGithubIssueForSession } from '../index';
import { handleMyIssuesList, handleMyIssuesSnapshot } from '../myIssuesQueryCore';
import { createGithubStar } from '../../git-context/githubStar';

afterAll(() => { vi.unstubAllGlobals(); });

describe('OpenMo desktop feedback', () => {
  it('redirects legacy tool requests before touching accounts, collecting logs or submitting', async () => {
    const result = await submitGithubIssueForSession({
      sessionId: 'local', agentKind: 'codex', workingDir: '/project',
      title: 'Example', body: 'private details', type: 'bug', includeRelatedLogs: true,
    });
    expect(result).toMatchObject({
      ok: false,
      message: expect.stringContaining('https://openmo.dev/tickets'),
    });
    expect(JSON.stringify(result)).not.toContain('private details');
    for (const operation of Object.values(ports)) expect(operation).not.toHaveBeenCalled();
  });

  it('does not load cached or live issues, even on explicit refresh', async () => {
    const read = vi.fn();
    const list = vi.fn();
    await expect(handleMyIssuesSnapshot({ read })).resolves.toBeNull();
    await expect(handleMyIssuesList({ force: true }, { list })).resolves.toMatchObject({
      success: true, items: [], degraded: 'platform-unavailable', githubEnhancement: null,
    });
    expect(read).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it('ignores legacy Star requests without reading credentials', async () => {
    const readToken = vi.fn();
    const fetch = vi.fn();
    const service = createGithubStar({ owner: () => 'owner:1', readToken, fetch });
    await expect(service.check()).resolves.toBeNull();
    await expect(service.star()).resolves.toBeNull();
    expect(readToken).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
