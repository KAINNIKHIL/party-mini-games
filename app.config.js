const GOOGLE_TEST_ANDROID_APP_ID = 'ca-app-pub-3940256099942544~3347511713';
const GOOGLE_TEST_IOS_APP_ID = 'ca-app-pub-3940256099942544~1458002511';

/**
 * Dynamic Expo config receiving static values from app.json via { config }.
 * Keeps AdMob App IDs configurable via environment variables / EAS Secrets,
 * defaulting to Google's official test App IDs during development.
 */
module.exports = ({ config }) => {
  // Always keep Google test App IDs during development profile builds
  const isDevProfile = process.env.EAS_BUILD_PROFILE === 'development';
  const androidAppId =
    !isDevProfile && process.env.ADMOB_ANDROID_APP_ID && process.env.ADMOB_ANDROID_APP_ID.trim()
      ? process.env.ADMOB_ANDROID_APP_ID.trim()
      : GOOGLE_TEST_ANDROID_APP_ID;
  const iosAppId =
    !isDevProfile && process.env.ADMOB_IOS_APP_ID && process.env.ADMOB_IOS_APP_ID.trim()
      ? process.env.ADMOB_IOS_APP_ID.trim()
      : GOOGLE_TEST_IOS_APP_ID;

  const existingPlugins = Array.isArray(config.plugins) ? config.plugins : [];
  const filteredPlugins = existingPlugins.filter((p) => {
    const name = Array.isArray(p) ? p[0] : p;
    return name !== 'react-native-google-mobile-ads';
  });

  return {
    ...config,
    plugins: [
      ...filteredPlugins,
      [
        'react-native-google-mobile-ads',
        {
          androidAppId,
          iosAppId,
        },
      ],
    ],
  };
};
