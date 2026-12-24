/**
 * Web implementation of AdMob initialization — strict no-op.
 * Never imports or requires react-native-google-mobile-ads.
 */
export function loadAdMobModule(): null {
  return null;
}

export function initAdMobOnce(): Promise<boolean> {
  return Promise.resolve(false);
}
