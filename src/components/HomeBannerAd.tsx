/**
 * Platform fallback module for TypeScript & non-native resolvers.
 * Metro resolves HomeBannerAd.native.tsx on Android/iOS and HomeBannerAd.web.tsx on Web.
 * Never imports or requires react-native-google-mobile-ads directly.
 */
export function HomeBannerAd() {
  return null;
}
