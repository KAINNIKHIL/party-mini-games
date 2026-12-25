import { Platform } from 'react-native';
import type { InterstitialAd } from 'react-native-google-mobile-ads';
import { areAdsEnabled, getInterstitialAdUnitId } from '../config/adsConfig';
import { initAdMobOnce, loadAdMobModule } from './adMobInit.native';

const INTERSTITIAL_COOLDOWN_MS = 90_000;

let loaded = false;
let loading = false;
let lastShownAt = 0;
let activeAd: InterstitialAd | null = null;
let unsubscribers: Array<() => void> = [];

function clearListeners() {
  for (const unsub of unsubscribers) {
    try {
      unsub();
    } catch {
      // ignore
    }
  }
  unsubscribers = [];
}

/**
 * Preloads a single non-personalized interstitial ad for after a completed
 * online match. Never called during offline play and never blocks gameplay.
 */
export function preloadOnlineInterstitial(): void {
  if (!areAdsEnabled() || Platform.OS !== 'android') return;
  if (loaded || loading) return;

  loading = true;
  void initAdMobOnce().then((ok) => {
    if (!ok) {
      loading = false;
      return;
    }
    try {
      const mod = loadAdMobModule();
      if (!mod || !mod.InterstitialAd || !mod.AdEventType) {
        loading = false;
        return;
      }
      clearListeners();
      const ad = mod.InterstitialAd.createForAdRequest(getInterstitialAdUnitId(), {
        requestNonPersonalizedAdsOnly: true,
      });
      activeAd = ad;
      unsubscribers.push(
        ad.addAdEventListener(mod.AdEventType.LOADED, () => {
          loaded = true;
          loading = false;
        }),
        ad.addAdEventListener(mod.AdEventType.ERROR, () => {
          loaded = false;
          loading = false;
          clearListeners();
          activeAd = null;
        }),
        ad.addAdEventListener(mod.AdEventType.CLOSED, () => {
          loaded = false;
          loading = false;
          clearListeners();
          activeAd = null;
        })
      );
      ad.load();
    } catch {
      loaded = false;
      loading = false;
      clearListeners();
      activeAd = null;
    }
  });
}

/**
 * Shows a preloaded interstitial strictly AFTER a completed online match.
 * Enforces cooldown, never throws, never interrupts active gameplay or offline mode.
 */
export async function showOnlineMatchInterstitial(): Promise<boolean> {
  if (!areAdsEnabled() || Platform.OS !== 'android') return false;
  if (Date.now() - lastShownAt < INTERSTITIAL_COOLDOWN_MS) return false;
  if (!loaded || !activeAd) return false;

  const ad = activeAd;
  loaded = false;
  try {
    await ad.show();
    lastShownAt = Date.now();
    return true;
  } catch {
    clearListeners();
    activeAd = null;
    return false;
  }
}
