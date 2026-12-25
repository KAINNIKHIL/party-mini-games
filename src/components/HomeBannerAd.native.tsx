import React, { Component, useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { areAdsEnabled, getHomeBannerAdUnitId } from '../config/adsConfig';
import { initAdMobOnce, loadAdMobModule } from '../services/adMobInit.native';

interface BoundaryState {
  hasError: boolean;
}

class BannerErrorBoundary extends Component<
  { children: React.ReactNode },
  BoundaryState
> {
  state: BoundaryState = { hasError: false };

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // Swallow banner rendering errors so the HomeScreen remains fully usable
  }

  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

type AdStatus = 'loading' | 'loaded' | 'failed';

const RETRY_COOLDOWN_MS = 60_000;

export interface HomeBannerAdProps {
  position?: 'top' | 'bottom';
}

function HomeBannerAdInner({ position = 'bottom' }: HomeBannerAdProps) {
  const [sdkReady, setSdkReady] = useState(false);
  const [status, setStatus] = useState<AdStatus>('loading');
  const [attemptKey, setAttemptKey] = useState(0);

  useEffect(() => {
    if (!areAdsEnabled()) return;
    let mounted = true;
    void initAdMobOnce().then((ok) => {
      if (mounted && ok) {
        setSdkReady(true);
      } else if (mounted) {
        setStatus('failed');
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Avoid excessive requests: retry only after a generous cooldown on failure
  useEffect(() => {
    if (status !== 'failed' || !sdkReady) return;
    const timer = setTimeout(() => {
      setStatus('loading');
      setAttemptKey((k) => k + 1);
    }, RETRY_COOLDOWN_MS);
    return () => clearTimeout(timer);
  }, [status, sdkReady]);

  if (!areAdsEnabled() || !sdkReady || Platform.OS !== 'android') {
    return null;
  }

  const mod = loadAdMobModule();
  if (!mod) {
    return null;
  }

  const { BannerAd, BannerAdSize } = mod;
  const unitId = getHomeBannerAdUnitId();
  const isVisible = status === 'loaded';

  return (
    <View
      pointerEvents={isVisible ? 'auto' : 'none'}
      style={[
        styles.slot,
        isVisible
          ? position === 'top'
            ? styles.slotVisibleTop
            : styles.slotVisibleBottom
          : styles.slotCollapsed,
      ]}
    >
      {status !== 'failed' && (
        <BannerAd
          key={attemptKey}
          unitId={unitId}
          size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
          requestOptions={{
            requestNonPersonalizedAdsOnly: true,
          }}
          onAdLoaded={() => setStatus('loaded')}
          onAdFailedToLoad={() => setStatus('failed')}
        />
      )}
    </View>
  );
}

/**
 * Dedicated, non-overlapping adaptive banner ad slot (native Android only).
 *
 * - Android anchored adaptive banner (test IDs forced in __DEV__).
 * - Never renders on Web, iOS, Expo Go, offline lobby, or offline gameplay.
 * - Starts collapsed and collapses completely on error/unavailability (zero blank space).
 * - Protected by an error boundary so SDK faults never crash the app.
 */
export function HomeBannerAd({ position = 'bottom' }: HomeBannerAdProps = {}) {
  if (!areAdsEnabled()) return null;
  return (
    <BannerErrorBoundary>
      <HomeBannerAdInner position={position} />
    </BannerErrorBoundary>
  );
}

const styles = StyleSheet.create({
  slot: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  slotVisibleBottom: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(30,42,58,0.1)',
    backgroundColor: '#FFFFFF',
  },
  slotVisibleTop: {
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(30,42,58,0.1)',
    backgroundColor: '#FFFFFF',
  },
  slotCollapsed: {
    height: 0,
    overflow: 'hidden',
    opacity: 0,
  },
});
