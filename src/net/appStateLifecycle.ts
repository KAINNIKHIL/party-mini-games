export type SimpleAppState = 'active' | 'background' | 'inactive' | 'unknown' | 'extension' | string;

export interface AppStateLifecycleDeps {
  hasSession: () => boolean;
  onEnterBackground: () => void;
  /** Checks socket liveness and recovers if stale. Guarded against concurrent runs. */
  onResumeForeground: () => Promise<void>;
}

/**
 * Pure AppState transition controller (testable without React Native):
 * - Ignores transient 'inactive' / 'unknown' / 'extension' states.
 * - Pauses heartbeat & retries only when genuinely entering 'background'.
 * - Never sends leave_room on backgrounding.
 * - Prevents duplicate concurrent foreground recovery checks on rapid transitions.
 */
export function createAppStateLifecycle(deps: AppStateLifecycleDeps) {
  let current: SimpleAppState = 'active';
  let foregroundCheckInFlight = false;

  const handleStateChange = (nextState: SimpleAppState): 'ignored' | 'background' | 'foreground' | 'foreground_no_session' | 'foreground_deduped' => {
    if (nextState !== 'background' && nextState !== 'active') {
      return 'ignored';
    }
    if (nextState === 'background') {
      if (current === 'background') {
        return 'ignored';
      }
      current = 'background';
      foregroundCheckInFlight = false;
      deps.onEnterBackground();
      return 'background';
    }

    // nextState === 'active'
    if (current !== 'background') {
      return 'ignored';
    }
    current = 'active';

    if (!deps.hasSession()) {
      return 'foreground_no_session';
    }
    if (foregroundCheckInFlight) {
      return 'foreground_deduped';
    }

    foregroundCheckInFlight = true;
    void deps.onResumeForeground().finally(() => {
      foregroundCheckInFlight = false;
    });
    return 'foreground';
  };

  return {
    handleStateChange,
    getState: () => current,
    isCheckInFlight: () => foregroundCheckInFlight,
  };
}
