import assert from 'node:assert/strict';

export default {
  openMoDesktop: true,
  name: 'openmo-cloud-coding', entry: './fixture.tsx', viewport: { width: 840, height: 750 },
  real: 'OpenMo coding tool choices, Codespaces import, SSH guide, host form and remote project dialog',
  notCovered: 'Live accounts, CLI authentication and remote network access',
  stubs: {
    'src/renderer/hooks/useControllableDevices': { partial: 'export const useControllableDevices = () => [];' },
    'src/renderer/hooks/useCCSessions': { partial: 'export const useCCSessions = () => ({ sessions: [] });' },
  },
  cases: {
    'ssh-guide': { about: 'Open the SSH tutorial, review connection help and resume the same host form' },
    default: { about: 'Running and stopped Codespaces and the four local coding tools' },
    provider: { about: 'Find all four tools in the provider wizard with ACP search' },
    clone: { about: 'Select a parent directory on a connected SSH server, then open the cloned repository' },
  },
  async check(page, ui) {
    if (ui.case === 'ssh-guide') {
      const guide = page.getByRole('button', { name: await ui.t('cloudCoding.sshGuide.link'), exact: true });
      await guide.waitFor();
      await ui.capture('ssh-entry');
      await guide.click();
      const dialog = page.getByRole('dialog', { name: await ui.t('cloudCoding.sshGuide.title') });
      await dialog.waitFor();
      await ui.capture('ssh-guide');
      await dialog.getByText(await ui.t('cloudCoding.sshGuide.helpTitle'), { exact: true }).click();
      await dialog.getByText(await ui.t('cloudCoding.sshGuide.help'), { exact: true }).waitFor();
      await dialog.getByRole('button', { name: await ui.t('settings.remote.add.title'), exact: true }).click();
      const field = page.getByLabel(await ui.t('settings.remote.add.alias'), { exact: true });
      await field.fill('my-server');
      await guide.click();
      await dialog.getByText(await ui.t('cloudCoding.sshGuide.phoneTitle'), { exact: true }).click();
      await dialog.getByText(await ui.t('cloudCoding.sshGuide.phone'), { exact: true }).waitFor();
      await dialog.getByRole('button', { name: await ui.t('cloudCoding.sshGuide.resume'), exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await field.inputValue(), 'my-server');
      return;
    }
    if (ui.case === 'provider') {
      await page.getByPlaceholder(await ui.t('settings.providers.wizard.searchPlaceholder')).fill('acp');
      for (const name of ['GitHub Copilot CLI', 'JetBrains Junie', 'Mistral Vibe', 'Augment Code · Auggie']) {
        await page.getByText(name, { exact: true }).waitFor();
      }
      await ui.capture('providers');
      return;
    }
    if (ui.case === 'clone') {
      await page.getByRole('radio', { name: await ui.t('cloudCoding.clone') }).click();
      const open = page.getByRole('button', { name: await ui.t('cloudCoding.cloneOpen') });
      assert.equal(await open.isDisabled(), true);
      await page.getByPlaceholder('owner/repo').fill('demo/notes');
      await page.getByRole('button', { name: 'projects', exact: true }).click();
      await ui.capture('clone-project');
      await open.click();
      await page.locator('body[data-selected="/home/dev/projects/notes"]').waitFor({ state: 'attached' });
    } else {
      await page.getByRole('button', { name: 'GitHub Codespaces' }).click();
      const buttons = page.getByRole('button', { name: await ui.t('cloudCoding.import'), exact: true });
      await buttons.first().waitFor();
      assert.equal(await buttons.first().isEnabled(), true);
      assert.equal(await buttons.last().isDisabled(), true);
      await page.getByText('GitHub Copilot CLI').waitFor();
      await ui.capture('cloud-and-tools');
    }
  },
};
