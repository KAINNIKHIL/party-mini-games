/**
 * Web implementation of online interstitial ads — strict no-op.
 * Never imports or requires react-native-google-mobile-ads.
 */
export function preloadOnlineInterstitial(): void {
  // no-op
}

export function showOnlineMatchInterstitial(): Promise<boolean> {
  return Promise.resolve(false);
}
