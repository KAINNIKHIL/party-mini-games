import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-render');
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
      'src/types.ts',
      'src/theme.ts',
      'src/config/adsConfig.ts',
      'src/games/utils.ts',
      'src/games/tankBattle.ts',
      'src/games/sumoPush.ts',
      'src/games/tronCycles.ts',
      'src/games/miniRacing.ts',
      'src/games/reactionTap.ts',
      'src/games/airHockey.ts',
      'src/games/classicBoard.ts',
      'src/games/bombTag.ts',
      'src/games/fallingFloor.ts',
      'src/games/sequenceMaster.ts',
      'src/games/mazeEscape.ts',
      'src/games/territoryRush.ts',
      'src/games/tugMasters.ts',
      'src/games/laserLab.ts',
      'src/games/invisiblePath.ts',
      'src/games/penaltyPanic.ts',
      'src/games/miniFootball.ts',
      'src/games/miniCricket.ts',
      'src/games/bullseyeBattle.ts',
      'src/games/diamondHeist.ts',
      'src/games/copsVsRobbers.ts',
      'src/games/miniGolf.ts',
      'src/games/towerTrouble.ts',
      'src/games/spinClash.ts',
      'src/games/targetFrenzy.ts',
      'src/games/stonePaperScissors.ts',
      'src/games/flappyChallenge.ts',
      'src/games/registry.ts',
      'src/components/multitouch.ts',
      'src/components/controlsLayout.ts',
      'src/components/SoundFeedback.ts',
      'src/components/ArcadeButton.tsx',
      'src/components/HomeBannerAd.tsx',
      'src/services/interstitialAd.ts',
      'src/components/CornerControls.tsx',
      'src/components/FixedAimJoystick.tsx',
      'src/components/SpsHandGesture.tsx',
      'src/components/FlappyCountdownOverlay.tsx',
      'src/components/FullScreenControlsOverlay.tsx',
      'src/components/GameArenaSvg.tsx',
      'src/components/ScorePodium.tsx',
      'src/net/onlineClient.ts',
      'src/screens/GameScreen.tsx',
    ],
    { stdio: 'inherit' }
  );

  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');

  // Lightweight stubs for native modules so we execute the REAL React components & hooks
  const mkComp = (tag) => {
    const Comp = React.forwardRef(({ children, ...props }, ref) =>
      React.createElement(tag, { ...props, ref: undefined }, children)
    );
    Comp.displayName = tag;
    return Comp;
  };
  const rnStub = {
    Platform: { OS: 'web', select: (o) => o.web ?? o.default },
    StyleSheet: {
      create: (s) => s,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    },
    View: mkComp('div'),
    Text: mkComp('span'),
    Pressable: ({ children, style, ...props }) => {
      const resolved = typeof style === 'function' ? style({ pressed: false }) : style;
      return React.createElement('button', { ...props, style: resolved }, typeof children === 'function' ? children({ pressed: false }) : children);
    },
    ScrollView: mkComp('div'),
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    Easing: {
      in: (fn) => fn,
      out: (fn) => fn,
      inOut: (fn) => fn,
      sin: (t) => t,
      quad: (t) => t,
      ease: (t) => t,
    },
    Animated: {
      Value: class MockVal {
        constructor(v) { this.v = v; }
        setValue(v) { this.v = v; }
        interpolate() { return this; }
      },
      View: mkComp('div'),
      timing: () => ({ start: () => {}, stop: () => {} }),
      spring: () => ({ start: () => {}, stop: () => {} }),
      parallel: () => ({ start: () => {}, stop: () => {} }),
      sequence: () => ({ start: () => {}, stop: () => {} }),
      loop: () => ({ start: () => {}, stop: () => {} }),
      multiply: (a) => a,
    },
    useWindowDimensions: () => ({ width: 390, height: 780 }),
  };
  const svgStub = new Proxy(
    {},
    {
      get: (_t, key) => {
        if (key === '__esModule') return true;
        if (key === 'default') return mkComp('svg');
        return mkComp(String(key).toLowerCase());
      },
    }
  );
  const hapticsStub = {
    ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
    NotificationFeedbackType: { Success: 'success', Error: 'error' },
    impactAsync: async () => {},
    notificationAsync: async () => {},
  };

  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'react-native') return rnStub;
    if (request === 'react-native-svg') return svgStub;
    if (request === 'expo-haptics') return hapticsStub;
    return origLoad.call(this, request, parent, isMain);
  };

  const { GAMES } = require(path.join(outDir, 'games', 'registry.js'));
  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));
  const { PLAYERS } = require(path.join(outDir, 'theme.js'));
  const { GameScreen } = require(path.join(outDir, 'screens', 'GameScreen.js'));

  const makePlayers = (count, allHuman) =>
    [0, 1, 2, 3].map((id) => ({
      id,
      active: id < count,
      isBot: allHuman ? false : id !== 0,
      name: PLAYERS[id].name,
      tournamentScore: 0,
    }));

  const makeRoom = () => ({
    roomCode: '',
    selfClientId: '',
    selfPlayerId: null,
    isHost: false,
    connected: false,
    players: [],
    selectedGame: null,
    variant: 'tictactoe',
    status: 'idle',
  });

  const remoteInputsRef = {
    current: { 0: EMPTY_INPUT(), 1: EMPTY_INPUT(), 2: EMPTY_INPUT(), 3: EMPTY_INPUT() },
  };

  let renders = 0;
  for (const game of GAMES) {
    const counts =
      game.id === 'tug_masters' ||
      game.id === 'penalty_panic' ||
      game.id === 'mini_football' ||
      game.id === 'mini_cricket' ||
      game.id === 'cops_vs_robbers'
        ? [2, 4]
        : [2, 3, 4];
    for (const count of counts) {
      const variants = game.id === 'classic_board' ? (count === 2 ? ['tictactoe', 'memory'] : ['memory']) : ['tictactoe'];
      for (const variant of variants) {
        for (const allHuman of [true, false]) {
          const activePlayers = Array.from({ length: count }, (_, i) => i);
          const html = renderToStaticMarkup(
            React.createElement(GameScreen, {
              game,
              variant,
              players: makePlayers(count, allHuman),
              activePlayers,
              seed: 101 + count,
              onlineRoom: makeRoom(),
              onlineClient: null,
              remoteState: null,
              remoteInputsRef,
              onRoundComplete: () => {},
              onPlayAgain: () => {},
              onExit: () => {},
            })
          );
          assert.ok(html.length > 50, `Expected non-empty render for ${game.id}`);
          if (game.id === 'flappy_challenge') {
            assert.ok(html.includes('GET READY!'), 'Flappy Challenge must render full-screen countdown overlay on start');
            assert.ok(html.includes('>3<'), 'Flappy Challenge countdown must start at 3');
          }
          if (game.id === 'reaction_tap') {
            assert.ok(!html.includes('GET READY!'), 'Reaction Tap must NOT render Flappy countdown overlay');
            assert.ok(!html.includes('TAP TO FLY!'), 'Reaction Tap must NOT render Flappy countdown overlay');
          }
          renders++;
        }
      }
    }
    console.log(`PASS render ${game.id} (all supported player counts & Human/Bot modes)`);
  }

  // Reconnect guard: online Flappy guest entering an already-live match must NOT flash countdown overlay
  const flappyMeta = GAMES.find((g) => g.id === 'flappy_challenge');
  const liveGuestHtml = renderToStaticMarkup(
    React.createElement(GameScreen, {
      game: flappyMeta,
      variant: 'tictactoe',
      players: makePlayers(2, true),
      activePlayers: [0, 1],
      seed: 999,
      onlineRoom: {
        ...makeRoom(),
        roomCode: 'ABCD',
        selfClientId: 'guest-1',
        selfPlayerId: 1,
        isHost: false,
        connected: true,
        status: 'playing',
      },
      onlineClient: null,
      remoteState: { elapsed: 2.5 },
      remoteCountdown: 0,
      remoteInputsRef,
      onRoundComplete: () => {},
      onPlayAgain: () => {},
      onExit: () => {},
    })
  );
  assert.ok(!liveGuestHtml.includes('GET READY!'), 'Reconnecting guest must NOT flash countdown on live match');
  assert.ok(!liveGuestHtml.includes('TAP TO FLY!'), 'Reconnecting guest must NOT flash GO! on live match');
  console.log('PASS Flappy Challenge reconnect guard (no countdown flash on live match)');

  console.log(`\nSuccessfully rendered ${renders} GameScreen configurations across all ${GAMES.length} games with ZERO runtime errors!`);
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
