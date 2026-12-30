import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy } from 'lucide-react';

import { useIsContentHeaderHidden } from '@/components/layout/ContentHeader';
import { InvisibleWindowDragStrip, WINDOW_NO_DRAG_STYLE } from '@/components/layout/windowDrag';
import { OpenMoSupportButton } from '@/components/log-support/OpenMoSupportButton';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { toast } from '@/lib/toast';

export function OpenMoFeedbackPage() {
  const { t } = useTranslation();
  const isContentHeaderHidden = useIsContentHeaderHidden();
  return (
    <div className="relative h-full w-full overflow-y-auto bg-content-area">
      {isContentHeaderHidden && <InvisibleWindowDragStrip />}
      <div className="mx-auto flex max-w-2xl flex-col gap-4 px-6 pb-6 pt-8">
        <header className="relative z-page-float flex flex-wrap items-center justify-between gap-3" style={WINDOW_NO_DRAG_STYLE}>
          <h1 className="text-15 font-medium text-foreground">{t('openmo.feedbackTitle')}</h1>
          <OpenMoSupportButton destination="support" size="sm" />
        </header>
        <OpenMoFeedback />
      </div>
    </div>
  );
}

export function OpenMoFeedback({ initialText = '' }: { initialText?: string }) {
  const { t } = useTranslation();
  const [feedback, setFeedback] = useState(initialText);
  const hintId = useId();
  const copyFeedback = async () => {
    try {
      await navigator.clipboard.writeText(feedback);
      toast.success(t('openmoAuthorize.copied'));
    } catch {
      toast.error(t('chat.media.copyFailed'));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p id={hintId} className="text-13 leading-relaxed text-[var(--text-secondary)]">
        {t('openmo.feedbackHint')}
      </p>
      <Textarea
        aria-label={t('openmo.feedbackTitle')}
        aria-describedby={hintId}
        placeholder={t('openmo.feedbackPlaceholder')}
        rows={7}
        value={feedback}
        onChange={setFeedback}
        className="resize-y"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" compact disabled={!feedback.trim()} onClick={() => void copyFeedback()}>
          <Copy size={13} aria-hidden />
          {t('openmo.copyFeedback')}
        </Button>
        <OpenMoSupportButton destination="tickets" variant="cta" />
      </div>
    </div>
  );
}
