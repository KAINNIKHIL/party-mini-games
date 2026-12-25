/**
 * Platform fallback module for TypeScript & non-native resolvers.
 * Metro resolves interstitialAd.native.ts on Android/iOS and interstitialAd.web.ts on Web.
 * Never imports or requires react-native-google-mobile-ads directly.
 */
export function preloadOnlineInterstitial(): void {
  // no-op
}

export function showOnlineMatchInterstitial(): Promise<boolean> {
  return Promise.resolve(false);
}
