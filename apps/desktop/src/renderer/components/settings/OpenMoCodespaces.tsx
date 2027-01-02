import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Cloud, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/lib/toast';
import { getDataOwnerGeneration, isDataOwnerGenerationCurrent } from '@/contexts/dataOwnerGeneration';

type Space = Awaited<ReturnType<typeof window.electronAPI.remoteSsh.codespaces>>[number];

export function OpenMoCodespaces({ refresh, existing }: { refresh: () => Promise<void>; existing: string[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Space[]>([]);
  const [busy, setBusy] = useState<string>();
  const [failure, setFailure] = useState(false);
  const generation = useRef(0);
  useEffect(() => () => { ++generation.current; }, []);
  const load = async (name?: string) => {
    const request = ++generation.current;
    const owner = getDataOwnerGeneration();
    const current = () => generation.current === request && isDataOwnerGenerationCurrent(owner);
    setFailure(false);
    setBusy(name ?? 'list');
    try {
      if (name) {
        await window.electronAPI.remoteSsh.importCodespace(name);
        if (!current()) return;
        await refresh();
        if (current()) toast.success(t('settings.remote.toast.added'));
      } else {
        setList([]);
        const next = await window.electronAPI.remoteSsh.codespaces();
        if (current()) setList(next);
      }
    } catch {
      if (current()) setFailure(true);
    } finally {
      if (current()) setBusy(undefined);
    }
  };
  return (
    <div className="rounded-xl border border-[var(--settings-theme-card-border)] bg-[var(--settings-theme-card-bg)]">
      <button type="button" aria-expanded={open} data-settings-search-action="Show existing GitHub Codespaces"
        className="flex w-full items-center gap-2 px-4 py-3 text-13 font-medium" onClick={() => {
          setOpen(!open);
          if (!open && !busy) void load();
        }}>
        <Cloud size={16} /> GitHub Codespaces
        <ChevronDown size={15} className={open ? 'ml-auto rotate-180' : 'ml-auto'} />
      </button>
      {open && <div className="flex flex-col gap-2 px-4 pb-3">
        <div className="flex items-start gap-3">
          <p className="flex-1 text-12 leading-5 text-[var(--text-secondary)]">{t('cloudCoding.spaces')}</p>
          <Button variant="secondary" size="sm" disabled={!!busy} onClick={() => void load()}
            aria-label={t('settings.remote.button.reload')} data-settings-search-action="Refresh Codespaces">
            <RefreshCw size={14} />
          </Button>
        </div>
        {failure && <p role="alert" className="text-12 text-[var(--warning-fg)]">{t('cloudCoding.ghError')}</p>}
        {!failure && !list.length && <p role="status" className="text-12 text-[var(--text-secondary)]">
          {t(busy ? 'newChat.addRemoteProject.existingLoading' : 'cloudCoding.empty')}
        </p>}
        {list.map(space => {
          const added = existing.includes('cs-' + space.name);
          return <div key={space.name} className="flex items-center gap-3 border-t border-[var(--border-default)] pt-2">
            <div className="min-w-0 flex-1 text-13">
              <div className="truncate">{space.repository || space.name}</div>
              <div className="truncate text-12 text-[var(--text-secondary)]">{space.name} · {space.state === 'Available' ? t('cloudCoding.running') : t('cloudCoding.inactive')}</div>
            </div>
            <Button variant="secondary" size="sm" loading={busy === space.name}
              data-settings-search-action="Import this running Codespace as an SSH host"
              disabled={added || !!busy || space.state !== 'Available'} onClick={() => void load(space.name)}>
              {t(added ? 'cloudCoding.added' : 'cloudCoding.import')}
            </Button>
          </div>;
        })}
      </div>}
    </div>
  );
}
