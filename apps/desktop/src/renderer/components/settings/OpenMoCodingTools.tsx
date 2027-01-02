import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInstalledGhosts } from '@/cindy-brain/useInstalledGhosts';
import { installInspectedGhostFromFile } from '@/cindy-brain/installFlow';
import { getDataOwnerGeneration, isDataOwnerGenerationCurrent } from '@/contexts/dataOwnerGeneration';
import { toast } from '@/lib/toast';
import { findInstalledLocalGhostForFileImport, installedGhostStoragePart } from '../../../shared/pluginIdentity';
import tools from '../../../shared/openmoCodingTools.json';
import { cardIcon, ProviderRow } from './ProviderRow';

export function OpenMoCodingTools({ query, onClose }: { query: string; onClose: () => void }) {
  const { t } = useTranslation();
  const installed = useInstalledGhosts();
  const [pending, setPending] = useState<string>();
  const choices = tools.filter(tool =>
    [tool.name, tool.command, tool.id, 'acp'].some(value => value.toLowerCase().includes(query)));
  const install = async (id: string) => {
    if (pending) return;
    const owner = getDataOwnerGeneration();
    setPending(id);
    try {
      const selected = await window.electronAPI.ghosts.pickFile(id);
      if (!isDataOwnerGenerationCurrent(owner) || 'canceled' in selected) return;
      const inspected = await window.electronAPI.ghosts.inspect(selected.filePath);
      if (!isDataOwnerGenerationCurrent(owner)) return;
      if (inspected.manifest.id !== 'openmo-' + id + '-acp' || !/^[a-f0-9]{64}$/i.test(inspected.packageSha256)) {
        toast.error(t('cindyFiles.invalid'));
        return;
      }
      onClose();
      await installInspectedGhostFromFile(selected.filePath, inspected, { t, alwaysConfirm: true }, owner);
    } catch {
      if (isDataOwnerGenerationCurrent(owner)) toast.error(t('cindyFiles.failed'));
    } finally {
      setPending(undefined);
    }
  };
  if (!choices.length) return null;
  return (
    <>
      <h3 className="px-3 pb-1 pt-3 text-12 font-medium text-[var(--text-secondary)]">{t('cloudCoding.local')}</h3>
      {choices.map(tool => {
        const ghost = findInstalledLocalGhostForFileImport(installed, 'openmo-' + tool.id + '-acp');
        return <ProviderRow key={tool.id} icon={cardIcon({ name: tool.name })} name={tool.name}
          busy={pending === tool.id} disabled={!!pending}
          meta={ghost ? t('settings.providers.wizard.configurePlugin') : t('cloudCoding.install')}
          onClick={() => {
            if (!ghost) { void install(tool.id); return; }
            onClose();
            window.location.hash = '#/plugins?device=local&section=settings&ghost=' + encodeURIComponent(installedGhostStoragePart(ghost));
          }} />;
      })}
      <button type="button" data-settings-search-action="Browse project coding engines in the plugin catalog"
        className="w-full rounded-lg px-3 py-2 text-left text-13 text-[var(--text-secondary)] hover:bg-[var(--surface-chip)]"
        onClick={() => {
          onClose();
          window.location.hash = '#/plugins?engines=acp';
        }}>{t('cloudCoding.tools')}</button>
    </>
  );
}
