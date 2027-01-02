import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import {
  isCommunitySkill, submissionCategories, type CommunitySkill, type SubmissionSummary,
} from '@cindy/maker-shared/openmo-submission';
import type { OpenMoSubmissionBridge, OpenMoSubmissionRequest } from '../../../shared/openmoSubmissions';
import { Button } from '@/components/ui/button';
import { useConfirmDialog } from '@/components/ui/confirm-dialog-provider';
import { getDataOwnerGeneration, subscribeDataOwnerGeneration } from '@/contexts/dataOwnerGeneration';
import { useOpenMoAccount } from '@/hooks/useOpenMoAccount';

const fields = 'block w-full min-w-0 rounded-lg border border-[var(--settings-input-border)] bg-[var(--settings-input-bg)] px-3 py-2 text-13 text-[var(--settings-input-text)] select-text focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]';
const initial: CommunitySkill = {
  slug: 'community-', displayName: '', version: '1.0.0', category: 'office',
  description: '', instructions: '', license: 'Apache-2.0',
};

export function OpenMoSubmissions() {
  const { profile, busy } = useOpenMoAccount();
  const owner = useSyncExternalStore(subscribeDataOwnerGeneration, getDataOwnerGeneration);
  const api = window.electronAPI?.openMoSkillSubmission;
  if (!api || !profile || busy || window.electronAPI.hostClientMode) return null;
  return <Submissions key={JSON.stringify([owner.dataOwnerId, owner.generation, profile.id])} account={profile.id} api={api} />;
}

function Submissions({ account, api }: { account: string; api: OpenMoSubmissionBridge }) {
  const { t } = useTranslation();
  const { confirm } = useConfirmDialog();
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [items, setItems] = useState<SubmissionSummary[]>([]);
  const [draft, setDraft] = useState<CommunitySkill | null>(null);
  const [consent, setConsent] = useState(false);
  const current = useRef(0);
  const active = useRef(false);
  useEffect(() => {
    const epoch = ++current.current;
    void api({ action: 'available', account }).then(result => {
      if (epoch === current.current) setAvailable(result.status === 'ok');
    }).catch(() => undefined);
    return () => { current.current++; };
  }, [api, account]);

  if (!available) return null;
  const label = (key: string) => t('skillhub.community.' + key);
  const edit = (value: CommunitySkill | null) => {
    setError('');
    setConsent(false);
    setDraft(value);
  };

  async function run(request: OpenMoSubmissionRequest) {
    if (active.current) return;
    active.current = true;
    const epoch = current.current;
    setBusy(true);
    setError('');
    try {
      if (request.action === 'withdraw' || request.action === 'delete') {
        const allowed = await confirm({
          title: label(request.action), description: label(request.action + 'Hint'),
          confirmText: label(request.action), cancelText: t('skillhub.detail.cancel'),
        });
        if (!allowed || epoch !== current.current) return;
      }
      const result = await api(request);
      if (epoch !== current.current) return;
      if (result.status === 'unavailable') {
        setAvailable(false);
        setItems([]);
        edit(null);
      } else if (result.status !== 'ok') {
        setError(result.status);
      } else {
        if (request.action === 'mine') setItems(result.items);
        else if (request.action === 'submit') {
          setItems(previous => [...result.items, ...previous]);
          edit(null);
        } else if (request.action === 'withdraw' || request.action === 'delete') {
          setItems(previous => [...result.items, ...previous.filter(row => row.id !== request.id)]);
        }
      }
    } catch {
      if (epoch === current.current) setError('failed');
    } finally {
      active.current = false;
      if (epoch === current.current) setBusy(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={next => {
      if (busy) return;
      setOpen(next);
      edit(null);
      setItems([]);
      if (next) void run({ action: 'mine', account });
    }}>
      <Dialog.Trigger asChild>
        <Button size="sm" variant="secondary" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          {label('title')}
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-scrim fixed inset-0 z-modal" />
        <Dialog.Content className="modal-panel fixed left-1/2 top-1/2 z-modal flex max-h-[88vh] w-[min(520px,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto p-5 text-13 text-[var(--text-primary)]"
          onPointerDownOutside={event => event.preventDefault()}>
          <div className="flex items-center justify-between gap-3">
            <Dialog.Title className="text-16 font-medium">{label(draft ? 'create' : 'title')}</Dialog.Title>
            <Dialog.Close disabled={busy} aria-label={t('skillhub.common.close')}><X size={16} /></Dialog.Close>
          </div>
          <Dialog.Description className="leading-5 text-[var(--text-secondary)]">{label('notice')}</Dialog.Description>
          {error && <p role="alert" className="text-[var(--text-danger)]">{label(error)}</p>}
          {draft ? (
            <form className="flex flex-col gap-3" onSubmit={event => {
              event.preventDefault();
              if (!consent || !isCommunitySkill(draft)) return setError('invalid');
              void run({ action: 'submit', account, skill: draft });
            }}>
              <label>{label('slug')}
                <span className="mt-1 flex items-center gap-1"><span>community-</span>
                  <input className={fields} required maxLength={54} value={draft.slug.slice(10)}
                    onChange={e => setDraft({ ...draft, slug: 'community-' + e.target.value.trim() })} />
                </span>
              </label>
              <label>{label('name')}<input className={fields} required maxLength={80} value={draft.displayName}
                onChange={e => setDraft({ ...draft, displayName: e.target.value })} /></label>
              <div className="grid grid-cols-2 gap-3">
                <label>{t('skillhub.publishDialog.versionLabel')}<input required className={fields} value={draft.version}
                  onChange={e => setDraft({ ...draft, version: e.target.value })} /></label>
                <label>{label('category')}<select className={fields} value={draft.category}
                  onChange={e => setDraft({ ...draft, category: e.target.value as CommunitySkill['category'] })}>
                  {submissionCategories.map(value => <option key={value} value={value}>{label(value)}</option>)}
                </select></label>
              </div>
              <label>{t('skillhub.publishDialog.descriptionLabel')}<textarea className={fields} required maxLength={512}
                value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /></label>
              <label>{label('instructions')}<textarea className={fields} rows={6} required maxLength={60000}
                value={draft.instructions} onChange={e => setDraft({ ...draft, instructions: e.target.value })} /></label>
              <label className="flex items-start gap-2"><input type="checkbox" checked={consent}
                onChange={e => setConsent(e.target.checked)} />{label('consent')}</label>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" disabled={busy} onClick={() => edit(null)}>{t('skillhub.detail.cancel')}</Button>
                <Button type="submit" disabled={busy || !consent}>{label('submit')}</Button>
              </div>
            </form>
          ) : (
            <>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run({ action: 'mine', account })}>{label('refresh')}</Button>
                <Button size="sm" disabled={busy} onClick={() => edit(initial)}>{label('create')}</Button>
              </div>
              {busy && <p role="status">{t('skillhub.remote.loading')}</p>}
              {!items.length && !busy && !error && <p className="py-4 text-center text-[var(--text-secondary)]">{label('empty')}</p>}
              {items.map(item => {
                const action = item.status === 'approved' || item.status === 'pending_review' ? 'withdraw' : 'delete';
                return <div key={item.id} className="flex items-start justify-between gap-3 border-t border-[var(--border-default)] pt-3">
                  <div className="min-w-0 break-words">
                    <p className="font-medium">{item.displayName}</p>
                    <p className="select-text text-12 text-[var(--text-secondary)]">{item.slug} · {item.version}</p>
                    <p>{item.status === 'pending_review' ? t('skillhub.detail.reviewing') :
                      item.status === 'rejected' ? t('skillhub.publishedStatus.rejected') : label(item.status)}</p>
                    {item.reason && <p className="text-[var(--text-secondary)]">{item.reason}</p>}
                  </div>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run({ action, account, id: item.id })}>{label(action)}</Button>
                </div>;
              })}
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
