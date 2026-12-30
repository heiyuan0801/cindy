import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { BRAND_NAME } from '@cindy/maker-shared/branding';

import { LOGIN_HANDOFF_TIMINGS, useLoginHandoff } from '@/contexts/LoginHandoffContext';
import { useIsDarkMode } from '@/components/markdown/useIsDarkMode';
import { readInitialDesktopOrgSplash } from '@/lib/orgSplash';
import {
  claimStartupSignatureWrite,
  ThemeSignature,
  useActiveThemeSignature,
} from '@/components/branding/ThemeSignature';

import openMoIcon from '../../../../assets/openmo/mark.svg';
import { logoLight, logoDark } from '@/hooks/useBrandLogo';
import slogan from '@/assets/openmo/slogan.svg';
import sloganDark from '@/assets/openmo/slogan-dark.svg';

import { brandPlacement, splashBrandPlacement } from './loginScale';
import { HERO, LOGIN_COLORS, LOGIN_LOCAL_MODE, SLOGAN, STAGE, WORDMARK } from './loginDesignTokens';
import { useViewportSize } from './LoginStage';

export function LoginBrandStage() {
  const handoff = useLoginHandoff();
  const { width, height } = useViewportSize();
  const panelBottomReserve =
    handoff.panelBottomReserve ??
    (handoff.brandLayout === 'login' ? LOGIN_LOCAL_MODE.reservedHeight : 0);
  const { scale, translateY } =
    handoff.brandLayout === 'splash'
      ? splashBrandPlacement(width, height)
      : brandPlacement(width, height, panelBottomReserve);
  const isDark = useIsDarkMode();
  const showStartupArtwork = !handoff.startSignals?.splashExitCompleted || handoff.brandExiting;
  const orgSplash = showStartupArtwork ? readInitialDesktopOrgSplash() : null;
  const [customSplashError, setCustomSplashError] = useState(false);
  const themedSplashSrc = isDark ? orgSplash?.darkSrc : orgSplash?.lightSrc;
  const fallbackSplashSrc = isDark ? orgSplash?.lightSrc : orgSplash?.darkSrc;
  const customSplashSrc =
    orgSplash && !customSplashError && handoff.brandLayout === 'splash'
      ? (themedSplashSrc ?? fallbackSplashSrc)
      : null;
  const customSplashBg =
    orgSplash && customSplashSrc
      ? ((isDark ? orgSplash.bgDark : orgSplash.bgLight)
        ?? (!themedSplashSrc ? (isDark ? orgSplash.bgLight : orgSplash.bgDark) : null)
        ?? LOGIN_COLORS.bgBase)
      : LOGIN_COLORS.bgBase;
  const wordmarkSrc = isDark ? logoDark : logoLight;
  const sloganSrc = isDark ? sloganDark : slogan;
  const signature = useActiveThemeSignature();
  const [writeSignature] = useState(() => handoff.brandLayout === 'splash' && claimStartupSignatureWrite());

  const settledRef = useRef<Set<string>>(new Set());
  const reportedRef = useRef(false);
  const handleAssetSettled = useCallback(
    (key: string) => {
      if (reportedRef.current) return;
      settledRef.current.add(key);
      if (settledRef.current.size >= 3) {
        reportedRef.current = true;
        handoff.reportBrandAssetsReady();
      }
    },
    [handoff],
  );
  const assetRef = useCallback(
    (key: string) => (el: HTMLImageElement | null) => {
      if (el && el.complete) handleAssetSettled(key);
    },
    [handleAssetSettled],
  );
  useEffect(() => {
    if (signature) handleAssetSettled('wordmark');
  }, [signature, handleAssetSettled]);

  const customAssetRef = useCallback(
    (el: HTMLImageElement | null) => {
      if (el && el.complete && !reportedRef.current) {
        reportedRef.current = true;
        handoff.reportBrandAssetsReady();
      }
    },
    [handoff],
  );

  if (!handoff.brandStageMounted) return null;

  const contentStyle: CSSProperties = handoff.brandExiting
    ? {
        opacity: 0,
        transition: 'opacity var(--splash-fade-duration) var(--splash-fade-easing)',
      }
    : {};

  const sloganStyle: CSSProperties = {
    left: (STAGE.width - SLOGAN.width) / 2,
    top: WORDMARK.inner.y + 40,
    width: SLOGAN.width,
    height: SLOGAN.height,
    opacity: handoff.sloganRevealed ? 1 : 0,
    transition: handoff.isPlaying
      ? `opacity ${LOGIN_HANDOFF_TIMINGS.sloganMs}ms ${LOGIN_HANDOFF_TIMINGS.sloganEasing}`
      : undefined,
  };

  return (
    <div
      aria-hidden
      data-testid="login-stage-root"
      className="pointer-events-none fixed inset-0 z-[9980] overflow-hidden"
    >
      <div
        aria-hidden
        data-testid="login-brand-bg"
        className="absolute inset-0"
        style={{
          backgroundColor: customSplashBg,
        }}
      />
      <div data-testid="login-brand-content" className="absolute inset-0" style={contentStyle}>
        {customSplashSrc && orgSplash ? (
          <img
            alt=""
            aria-hidden
            draggable={false}
            data-testid="org-splash-artwork"
            ref={customAssetRef}
            onLoad={() => {
              if (!reportedRef.current) {
                reportedRef.current = true;
                handoff.reportBrandAssetsReady();
              }
            }}
            onError={() => {
              setCustomSplashError(true);
            }}
            className={
              orgSplash.fitMode === 'contain'
                ? 'pointer-events-none h-full w-full select-none object-contain p-16'
                : 'pointer-events-none h-full w-full select-none object-cover'
            }
            src={customSplashSrc}
          />
        ) : (
        <div
          data-testid="login-brand-canvas"
          className="absolute left-1/2 top-1/2"
          style={{
            width: STAGE.width,
            height: STAGE.height,
            transform: `translate(-50%, calc(-50% + ${translateY}px)) scale(${scale})`,
            transformOrigin: '50% 50%',
            transition:
              handoff.isPlaying &&
              handoff.brandLayout === 'login' &&
              (handoff.phase === 'panel' || handoff.phase === 'slogan')
                ? `transform ${LOGIN_HANDOFF_TIMINGS.panelMs}ms ${LOGIN_HANDOFF_TIMINGS.panelEasing}`
                : undefined,
          }}
        >
          <img
            alt=""
            aria-hidden
            draggable={false}
            data-testid="login-brand-hero"
            ref={assetRef('hero')}
            onLoad={() => handleAssetSettled('hero')}
            onError={() => handleAssetSettled('hero')}
            className="pointer-events-none absolute select-none object-cover"
            src={openMoIcon}
            style={{
              left: HERO.x,
              top: HERO.y,
              width: HERO.size,
              height: HERO.size,
              padding: HERO.size * 0.315,
              borderRadius: '50%',
            }}
          />
          {signature ? (
            <ThemeSignature
              signature={signature}
              write={writeSignature && handoff.phase !== 'done' && handoff.brandLayout === 'splash'}
              label={BRAND_NAME}
              className="pointer-events-none absolute select-none"
              style={{
                left: WORDMARK.inner.x,
                top: WORDMARK.inner.y - 95,
                width: WORDMARK.inner.width,
                height: WORDMARK.inner.height,
              }}
            />
          ) : (
            <img
              alt={BRAND_NAME}
              draggable={false}
              data-testid="login-brand-wordmark"
              ref={assetRef('wordmark')}
              onLoad={() => handleAssetSettled('wordmark')}
              onError={() => handleAssetSettled('wordmark')}
              className="pointer-events-none absolute select-none object-contain"
              src={wordmarkSrc}
              style={{
                left: WORDMARK.inner.x,
                top: WORDMARK.inner.y - 95,
                width: WORDMARK.inner.width,
                height: WORDMARK.inner.height,
              }}
            />
          )}
          <img
            alt=""
            aria-hidden
            draggable={false}
            data-testid="login-slogan"
            ref={assetRef('slogan')}
            onLoad={() => handleAssetSettled('slogan')}
            onError={() => handleAssetSettled('slogan')}
            className="pointer-events-none absolute select-none object-contain"
            src={sloganSrc}
            style={sloganStyle}
          />
        </div>
        )}
      </div>
    </div>
  );
}
