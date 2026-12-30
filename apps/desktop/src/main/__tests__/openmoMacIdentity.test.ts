import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mac = vi.hoisted(() => ({
  isPackaged: true,
  isInApplicationsFolder: vi.fn(),
  getAppPath: vi.fn(),
  run: vi.fn(),
  access: vi.fn(),
  lstat: vi.fn(),
}));

vi.mock('electron', () => ({ app: mac }));
vi.mock('node:fs/promises', () => ({ access: mac.access, lstat: mac.lstat }));
vi.mock('node:child_process', () => ({
  execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: mac.run }),
}));
import { openMoMacCanAutoInstall } from '../openmoMacIdentity';

const bundle = '/Applications/OpenMo.app';
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const describeApp = (team: string) => ({ stderr: 'Identifier=dev.openmo.desktop\nTeamIdentifier=' + team + '\n' });

describe('OpenMo macOS update eligibility', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
    mac.isPackaged = true;
    mac.isInApplicationsFolder.mockReturnValue(true);
    mac.getAppPath.mockReturnValue(bundle + '/Contents/Resources/app.asar');
    mac.lstat.mockResolvedValue({ isDirectory: () => true });
    mac.run.mockImplementation(async (file: string, args: string[]) => {
      if (file === '/usr/bin/plutil') return { stdout: 'dev.openmo.desktop\n' };
      if (args[0] === '-dv') return describeApp('TEAMAAAAAA');
      if (args[0] === '--verify') return {};
      throw new Error('unexpected invocation');
    });
  });
  afterEach(() => { Object.defineProperty(process, 'platform', platform); });

  it('requires Apple Developer ID, the installed Team and the exact app identifier', async () => {
    expect(await openMoMacCanAutoInstall()).toBe(true);
    expect(mac.run).toHaveBeenLastCalledWith('/usr/bin/codesign', [
      '--verify', '--deep', '--strict', '-R',
      expect.stringContaining('identifier "dev.openmo.desktop"'),
      bundle,
    ], expect.objectContaining({ timeout: 30000 }));
    const rule = mac.run.mock.calls.at(-1)![1][4];
    expect(rule).toContain('anchor apple generic');
    expect(rule).toContain('certificate leaf[subject.OU] = "TEAMAAAAAA"');
    expect(rule).toContain('certificate leaf[field.1.2.840.113635.100.6.1.13] exists');
  });

  it('blocks ad hoc signatures, invalid signatures, and other app identities', async () => {
    mac.run.mockResolvedValueOnce({ stdout: 'dev.openmo.desktop' }).mockResolvedValueOnce(describeApp('not set'));
    expect(await openMoMacCanAutoInstall()).toBe(false);
    mac.run.mockResolvedValueOnce({ stdout: 'dev.openmo.desktop' })
      .mockResolvedValueOnce(describeApp('TEAMAAAAAA')).mockRejectedValueOnce(new Error('failed'));
    expect(await openMoMacCanAutoInstall()).toBe(false);
    mac.run.mockResolvedValueOnce({ stdout: 'com.xd.cindy' });
    expect(await openMoMacCanAutoInstall()).toBe(false);
  });

  it('skips verification for development, translocation, nonwritable parent, symlink and another platform', async () => {
    mac.isPackaged = false;
    expect(await openMoMacCanAutoInstall()).toBe(false);
    mac.isPackaged = true;
    mac.isInApplicationsFolder.mockReturnValueOnce(false);
    expect(await openMoMacCanAutoInstall()).toBe(false);
    mac.access.mockRejectedValueOnce(new Error('read only'));
    expect(await openMoMacCanAutoInstall()).toBe(false);
    mac.lstat.mockResolvedValueOnce({ isDirectory: () => false });
    expect(await openMoMacCanAutoInstall()).toBe(false);
    Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
    expect(await openMoMacCanAutoInstall()).toBe(false);
    expect(mac.run).not.toHaveBeenCalled();
  });
});
