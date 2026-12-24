/**
 * Platform fallback module for TypeScript & non-native resolvers.
 * Metro resolves adMobInit.native.ts on Android/iOS and adMobInit.web.ts on Web.
 * Never imports or requires react-native-google-mobile-ads directly.
 */
export function loadAdMobModule(): null {
  return null;
}

export function initAdMobOnce(): Promise<boolean> {
  return Promise.resolve(false);
}
