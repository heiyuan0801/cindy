import { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Check, Clock3, Copy, ExternalLink, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { WINDOW_DRAG_STYLE, WINDOW_NO_DRAG_STYLE } from '@/components/layout/windowDrag';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import type { OpenMoAuthorization } from '../../../shared/openmoAccount';

interface OpenMoAuthorizeDialogProps {
  state: OpenMoAuthorization;
  onOpen: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onPassword: () => void;
}

function AuthorizationLink({ url, copied }: { url: string; copied?: boolean }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => {
    if (copied) setFeedback('copied');
  }, [copied]);
  useEffect(() => {
    if (feedback !== 'copied') return;
    const timer = window.setTimeout(() => setFeedback(null), 2400);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setFeedback('copied');
    } catch {
      input.current?.focus();
      input.current?.select();
      setFeedback('failed');
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          inputRef={input}
          ariaLabel={t('openmoAuthorize.linkLabel')}
          autoComplete="off"
          spellCheck={false}
          value={url}
          readOnly
          mono
          onFocus={event => event.currentTarget.select()}
          onChange={() => undefined}
          className="min-w-0 flex-[1_1_140px]"
          inputClassName="select-text"
        />
        <Button variant="secondary" onClick={() => void copy()}>
          {feedback === 'copied' ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
          <span aria-live="polite">
            {t(feedback === 'copied' ? 'openmoAuthorize.copied' : 'openmoAuthorize.link')}
          </span>
        </Button>
      </div>
      {feedback === 'failed' && (
        <p role="alert" className="text-12 text-[var(--error-fg)]">
          {t('openmoAuthorize.copyFailed')}
        </p>
      )}
    </div>
  );
}

export function OpenMoAuthorizeDialog({
  state, onOpen, onCancel, onRetry, onPassword,
}: OpenMoAuthorizeDialogProps) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (state.status !== 'pending') return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
    };
  }, [state.status, state.expiresAt]);

  const seconds = Math.max(0, Math.ceil(((state.expiresAt ?? 0) - now) / 1000));
  const status = state.status !== 'pending' ? state.status
    : !state.userCode || !state.url || !Number.isFinite(seconds) ? 'error'
    : seconds === 0 ? 'expired' : 'pending';
  const countdown = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');

  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onCancel(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-scrim fixed inset-0 z-modal" style={WINDOW_DRAG_STYLE}>
          <Dialog.Content
            style={WINDOW_NO_DRAG_STYLE}
            className="modal-panel fixed inset-0 z-modal m-auto flex h-fit max-h-[calc(100vh-32px)] w-[min(450px,calc(100vw-32px))] flex-col gap-4 overflow-y-auto overscroll-contain p-5 text-[var(--text-primary)] outline-none"
            onOpenAutoFocus={event => {
              event.preventDefault();
              (event.currentTarget as HTMLElement).focus({ preventScroll: true });
            }}
            onPointerDownOutside={event => event.preventDefault()}
          >
            <div className="flex flex-col gap-2">
              <Dialog.Title className="flex items-center gap-2 text-18 font-semibold">
                {status === 'starting' ? <Spinner size={19} /> : <ShieldCheck size={20} aria-hidden />}
                {t('openmoAuthorize.title')}
              </Dialog.Title>
              <Dialog.Description aria-live="polite" className="text-13 leading-relaxed text-[var(--text-secondary)]">
                {t(`openmoAuthorize.${status}`)}
              </Dialog.Description>
            </div>
            {status === 'pending' && state.url && (
              <>
                <div className="flex flex-col items-center gap-1 rounded-xl border border-[var(--border-default)] bg-[var(--surface)] p-4">
                  <div className="text-12 text-[var(--text-secondary)]">{t('openmoAuthorize.code')}</div>
                  <div className="select-text font-mono text-28 font-semibold tracking-widest" dir="ltr">
                    {state.userCode}
                  </div>
                  <div role="timer" className="flex items-center gap-1.5 text-12 tabular-nums text-[var(--text-secondary)]">
                    <Clock3 size={13} aria-hidden />
                    {t('openmoAuthorize.remaining', { time: countdown })}
                  </div>
                </div>
                <AuthorizationLink key={state.url} url={state.url} copied={state.copied} />
                <p className="text-12 leading-relaxed text-[var(--text-secondary)]">{t('openmoAuthorize.privacy')}</p>
              </>
            )}
            {status !== 'starting' && (
              <Button
                variant="cta"
                size="lg"
                className="w-full"
                onClick={status === 'pending' ? onOpen : onRetry}
              >
                {status === 'pending' && <ExternalLink size={15} aria-hidden />}
                {status === 'pending' ? t('openmoAuthorize.reopen') : t('login.retry')}
              </Button>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="secondary" size="sm" compact tone="quiet" onClick={onPassword}>
                {t('openmoAuthorize.password')}
              </Button>
              <Button variant="secondary" size="sm" compact onClick={onCancel}>
                {t('login.cancel')}
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
