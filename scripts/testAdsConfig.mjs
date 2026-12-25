import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-ads');
const tscPath = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

fs.rmSync(outDir, { recursive: true, force: true });

try {
  execFileSync(
    process.execPath,
    [
      tscPath,
      '--module', 'commonjs',
      '--target', 'ES2020',
      '--jsx', 'react-jsx',
      '--moduleResolution', 'node',
      '--esModuleInterop',
      '--strict',
      '--skipLibCheck',
      '--outDir', outDir,
      'src/config/adsConfig.ts',
      'src/services/adMobInit.native.ts',
      'src/services/adMobInit.web.ts',
      'src/services/interstitialAd.native.ts',
      'src/services/interstitialAd.web.ts',
      'src/components/HomeBannerAd.native.tsx',
      'src/components/HomeBannerAd.web.tsx',
    ],
    { stdio: 'inherit' }
  );

  // Verify app.config.js defaults to test App IDs & respects env override
  const baseExpoCfg = require(path.join(root, 'app.json')).expo;
  delete process.env.ADMOB_ANDROID_APP_ID;
  const defCfg = require(path.join(root, 'app.config.js'))({ config: baseExpoCfg });
  const defPlugin = defCfg.plugins.find((p) => Array.isArray(p) && p[0] === 'react-native-google-mobile-ads');
  assert.ok(defPlugin, 'AdMob Expo plugin must be registered');
  assert.equal(defPlugin[1].androidAppId, 'ca-app-pub-3940256099942544~3347511713');

  process.env.ADMOB_ANDROID_APP_ID = 'ca-app-pub-0000000000000000~1111111111';
  process.env.EAS_BUILD_PROFILE = 'production';
  const prodCfg = require(path.join(root, 'app.config.js'))({ config: baseExpoCfg });
  const prodPlugin = prodCfg.plugins.find((p) => Array.isArray(p) && p[0] === 'react-native-google-mobile-ads');
  assert.equal(prodPlugin[1].androidAppId, 'ca-app-pub-0000000000000000~1111111111');
  // Development EAS profile ALWAYS forces Google test App ID even if prod env var is set
  process.env.EAS_BUILD_PROFILE = 'development';
  const devProfileCfg = require(path.join(root, 'app.config.js'))({ config: baseExpoCfg });
  const devProfilePlugin = devProfileCfg.plugins.find((p) => Array.isArray(p) && p[0] === 'react-native-google-mobile-ads');
  assert.equal(devProfilePlugin[1].androidAppId, 'ca-app-pub-3940256099942544~3347511713');
  delete process.env.EAS_BUILD_PROFILE;
  delete process.env.ADMOB_ANDROID_APP_ID;

  // Test RN stubs across Android and Web
  let currentOS = 'android';
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'react-native') {
      return {
        Platform: { get OS() { return currentOS; } },
        StyleSheet: { create: (s) => s },
        View: ({ children, ...p }) => React.createElement('div', p, children),
      };
    }
    if (request === 'react-native-google-mobile-ads') {
      throw new Error('Native module unavailable (Expo Go / test simulation)');
    }
    return origLoad.call(this, request, parent, isMain);
  };

  const adsCfg = require(path.join(outDir, 'config', 'adsConfig.js'));
  const adInitNative = require(path.join(outDir, 'services', 'adMobInit.native.js'));
  const adInitWeb = require(path.join(outDir, 'services', 'adMobInit.web.js'));
  const intNative = require(path.join(outDir, 'services', 'interstitialAd.native.js'));
  const intWeb = require(path.join(outDir, 'services', 'interstitialAd.web.js'));
  const { HomeBannerAd: HomeBannerAdNative } = require(path.join(outDir, 'components', 'HomeBannerAd.native.js'));
  const { HomeBannerAd: HomeBannerAdWeb } = require(path.join(outDir, 'components', 'HomeBannerAd.web.js'));

  // 1. Dev mode ALWAYS forces Google test unit IDs even if prod env vars are set
  globalThis.__DEV__ = true;
  process.env.EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID = 'ca-app-pub-9999999999999999/8888888888';
  process.env.EXPO_PUBLIC_ADMOB_ANDROID_INTERSTITIAL_ID = 'ca-app-pub-9999999999999999/7777777777';
  assert.equal(adsCfg.getHomeBannerAdUnitId(), adsCfg.GOOGLE_TEST_ANDROID_BANNER_UNIT_ID);
  assert.equal(adsCfg.getInterstitialAdUnitId(), adsCfg.GOOGLE_TEST_ANDROID_INTERSTITIAL_UNIT_ID);

  // 2. Prod mode uses configured env vars, or safely falls back to test IDs
  globalThis.__DEV__ = false;
  assert.equal(adsCfg.getHomeBannerAdUnitId(), 'ca-app-pub-9999999999999999/8888888888');
  assert.equal(adsCfg.getInterstitialAdUnitId(), 'ca-app-pub-9999999999999999/7777777777');
  delete process.env.EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID;
  delete process.env.EXPO_PUBLIC_ADMOB_ANDROID_INTERSTITIAL_ID;
  assert.equal(adsCfg.getHomeBannerAdUnitId(), adsCfg.GOOGLE_TEST_ANDROID_BANNER_UNIT_ID);
  assert.equal(adsCfg.getInterstitialAdUnitId(), adsCfg.GOOGLE_TEST_ANDROID_INTERSTITIAL_UNIT_ID);

  // 3. Kill switch disables ads cleanly
  process.env.EXPO_PUBLIC_ADS_ENABLED = 'false';
  assert.equal(adsCfg.areAdsEnabled(), false);
  delete process.env.EXPO_PUBLIC_ADS_ENABLED;
  assert.equal(adsCfg.areAdsEnabled(), true);

  // 4. Web implementation is a pure no-op and NEVER loads react-native-google-mobile-ads
  currentOS = 'web';
  assert.equal(adsCfg.areAdsEnabled(), false);
  assert.equal(adInitWeb.loadAdMobModule(), null);
  assert.equal(await adInitWeb.initAdMobOnce(), false);
  assert.equal(await intWeb.showOnlineMatchInterstitial(), false);
  assert.equal(renderToStaticMarkup(React.createElement(HomeBannerAdWeb)), '');
  assert.equal(renderToStaticMarkup(React.createElement(HomeBannerAdNative)), '');

  // Verify web & fallback files contain no import/require of react-native-google-mobile-ads
  const importRe = /(?:from|require\s*\()\s*['"]react-native-google-mobile-ads['"]/;
  for (const rel of [
    ['src', 'components', 'HomeBannerAd.web.tsx'],
    ['src', 'components', 'HomeBannerAd.tsx'],
    ['src', 'services', 'adMobInit.web.ts'],
    ['src', 'services', 'adMobInit.ts'],
    ['src', 'services', 'interstitialAd.web.ts'],
    ['src', 'services', 'interstitialAd.ts'],
  ]) {
    const src = fs.readFileSync(path.join(root, ...rel), 'utf8');
    assert.ok(!importRe.test(src), `${rel.join('/')} must not import/require react-native-google-mobile-ads`);
  }

  // Ensure NO real production publisher IDs are hardcoded in source/config files
  for (const rel of [
    ['app.config.js'],
    ['app.json'],
    ['eas.json'],
    ['.env.example'],
    ['src', 'config', 'adsConfig.ts'],
    ['src', 'services', 'interstitialAd.native.ts'],
    ['src', 'components', 'HomeBannerAd.native.tsx'],
  ]) {
    const src = fs.readFileSync(path.join(root, ...rel), 'utf8');
    assert.ok(!src.includes('3539792396808245'), `${rel.join('/')} must not hardcode production AdMob IDs`);
  }

  // 5. Android without native binary (Expo Go simulation) fails safely & collapses to empty
  currentOS = 'android';
  assert.equal(adInitNative.loadAdMobModule(), null);
  const ok = await adInitNative.initAdMobOnce();
  assert.equal(ok, false);
  intNative.preloadOnlineInterstitial();
  assert.equal(await intNative.showOnlineMatchInterstitial(), false);
  assert.equal(renderToStaticMarkup(React.createElement(HomeBannerAdNative)), '');

  console.log('PASS AdMob config, dev test-ID guards (App/Banner/Interstitial), kill switch, no hardcoded prod IDs, and safe fallbacks');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
