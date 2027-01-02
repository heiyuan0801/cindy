import { useRef, type CSSProperties, type RefObject } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ChevronDown, CircleHelp, KeyRound, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';

interface OpenMoSshGuideProps {
  adding: boolean;
  aliasRef: RefObject<HTMLInputElement | null>;
  onAdd: () => void;
  onManageKeys: () => void;
}

const examples = [
  ['alias', 'my-server'],
  ['hostname', 'example.com'],
  ['user', 'ubuntu'],
  ['port', '22'],
] as const;

const steps = ['prepare', 'keys', 'connect', 'project'] as const;
const noDrag = { WebkitAppRegion: 'no-drag' } as CSSProperties;

export function OpenMoSshGuide({ adding, aliasRef, onAdd, onManageKeys }: OpenMoSshGuideProps) {
  const { t } = useTranslation();
  const next = useRef<'form' | 'keys' | null>(null);

  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <button
          type="button"
          data-settings-search-action="View the SSH server connection guide"
          className="inline-flex min-h-8 items-center gap-1 rounded-full px-1 text-12 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <CircleHelp size={14} aria-hidden className="shrink-0" />
          {t('cloudCoding.sshGuide.link')}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-scrim fixed inset-0 z-modal-raised" style={noDrag} />
        <Dialog.Content
          className="modal-panel fixed left-1/2 top-1/2 z-modal-raised flex max-h-[90vh] w-[min(540px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col"
          style={noDrag}
          onCloseAutoFocus={event => {
            const action = next.current;
            next.current = null;
            if (action === 'form' && aliasRef.current) {
              event.preventDefault();
              aliasRef.current.focus();
            }
            if (action === 'keys') onManageKeys();
          }}
        >
          <div className="flex shrink-0 items-start justify-between gap-3 px-5 pb-3 pt-5">
            <div>
              <Dialog.Title className="text-16 font-medium text-[var(--text-primary)]">
                {t('cloudCoding.sshGuide.title')}
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-13 leading-5 text-[var(--text-secondary)]">
                {t('cloudCoding.sshGuide.intro')}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" aria-label={t('settings.remote.keys.close')}
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
                <X size={16} aria-hidden />
              </button>
            </Dialog.Close>
          </div>
          <div className="min-h-0 select-text overflow-y-auto overscroll-contain px-5 pb-3 text-13 leading-5 text-[var(--text-secondary)]">
            <ol className="flex flex-col gap-3">
              {steps.map((step, index) => (
                <li key={step} className="flex gap-2.5">
                  <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--surface-chip)] text-12 font-medium text-[var(--text-primary)]">{index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-medium text-[var(--text-primary)]">{t(`cloudCoding.sshGuide.${step}Title`)}</h3>
                    <p className="mt-0.5">{t(`cloudCoding.sshGuide.${step}`)}</p>
                    {step === 'prepare' && (
                      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl bg-[var(--surface-chip)] px-3 py-2">
                        {examples.map(([key, value]) => (
                          <div key={key} className="min-w-0">
                            <dt className="text-12">{t(`settings.remote.add.${key}`)}</dt>
                            <dd className="break-words text-[var(--text-primary)]">{value}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </div>
                </li>
              ))}
            </ol>
            <div className="mt-4 border-t border-[var(--border-default)]">
              {(['help', 'phone'] as const).map(topic => (
                <details key={topic} className="group">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg py-2 font-medium text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
                    {t(`cloudCoding.sshGuide.${topic}Title`)}
                    <ChevronDown size={14} aria-hidden className="shrink-0 group-open:rotate-180" />
                  </summary>
                  <p className="pb-2">{t(`cloudCoding.sshGuide.${topic}`)}</p>
                </details>
              ))}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-[var(--border-default)] px-5 py-3">
            <Dialog.Close asChild>
              <Button compact variant="secondary" onClick={() => { next.current = 'keys'; }}>
                <KeyRound size={14} aria-hidden />
                {t('settings.remote.button.manageKeys')}
              </Button>
            </Dialog.Close>
            <Dialog.Close asChild>
              <Button compact onClick={() => { next.current = 'form'; onAdd(); }}>
                {t(adding ? 'cloudCoding.sshGuide.resume' : 'settings.remote.add.title')}
              </Button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
