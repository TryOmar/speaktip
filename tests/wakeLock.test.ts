import { test } from 'node:test';
import assert from 'node:assert';

interface MockSentinel {
  released: boolean;
  type: string;
  releaseCallCount: number;
  release(): Promise<void>;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
  simulateBrowserRelease(): void;
}

function createMockSentinel(type = 'screen'): MockSentinel {
  const listeners: Record<string, Array<() => void>> = {};
  const sentinel: MockSentinel = {
    released: false,
    type,
    releaseCallCount: 0,
    async release() {
      sentinel.released = true;
      sentinel.releaseCallCount++;
      (listeners['release'] || []).forEach((cb) => cb());
    },
    addEventListener(event, listener) {
      if (!listeners[event]) listeners[event] = [];
      listeners[event].push(listener);
    },
    removeEventListener(event, listener) {
      if (listeners[event]) {
        listeners[event] = listeners[event].filter((cb) => cb !== listener);
      }
    },
    simulateBrowserRelease() {
      sentinel.released = true;
      (listeners['release'] || []).forEach((cb) => cb());
    },
  };
  return sentinel;
}

test('WakeLock: request acquires screen wake lock sentinel and tracks release', async () => {
  let requestedType: string | null = null;
  const sentinel = createMockSentinel('screen');

  const mockNavigator = {
    wakeLock: {
      request: async (type: string) => {
        requestedType = type;
        return sentinel;
      },
    },
  };

  const acquired = await mockNavigator.wakeLock.request('screen');
  assert.strictEqual(requestedType, 'screen');
  assert.strictEqual(acquired.released, false);

  await acquired.release();
  assert.strictEqual(acquired.released, true);
  assert.strictEqual(sentinel.releaseCallCount, 1);
});

test('WakeLock Re-acquisition: simulates visibilitychange lifecycle', async () => {
  let requestCallCount = 0;
  const sentinels: MockSentinel[] = [];

  const mockWakeLockApi = {
    request: async (type: string) => {
      requestCallCount++;
      const s = createMockSentinel(type);
      sentinels.push(s);
      return s;
    },
  };

  // State tracker mimicking useWebSpeechSTT wakeLockRef and phase logic
  let activeSentinel: MockSentinel | null = null;
  let isLiveOrActive = true;

  const requestWakeLock = async () => {
    if (!activeSentinel || activeSentinel.released) {
      const s = await mockWakeLockApi.request('screen');
      activeSentinel = s;
      s.addEventListener('release', () => {
        if (activeSentinel === s) {
          activeSentinel = null;
        }
      });
    }
  };

  // 1. Initial acquisition when STT enters live phase
  await requestWakeLock();
  assert.strictEqual(requestCallCount, 1);
  assert.ok(activeSentinel);
  assert.strictEqual((activeSentinel as MockSentinel).released, false);

  // 2. User switches away from tab: browser automatically releases wake lock
  const firstSentinel = activeSentinel as MockSentinel;
  firstSentinel.simulateBrowserRelease();
  assert.strictEqual(firstSentinel.released, true);
  assert.strictEqual(activeSentinel, null, 'Active sentinel reference should clear on release event');

  // 3. User returns to tab: visibilitychange event fires with document.visibilityState === 'visible'
  const handleVisibilityChange = async (visibilityState: 'visible' | 'hidden') => {
    if (visibilityState === 'visible' && isLiveOrActive) {
      await requestWakeLock();
    }
  };

  // Tab becomes visible again while live recording is active
  await handleVisibilityChange('visible');

  // Verification: WakeLock was re-requested and new sentinel is active
  assert.strictEqual(requestCallCount, 2, 'requestWakeLock should have been called again on visibilitychange to visible');
  assert.ok(activeSentinel);
  assert.notStrictEqual(activeSentinel, firstSentinel, 'New sentinel instance must be established');
  assert.strictEqual((activeSentinel as MockSentinel).released, false);

  // 4. Tab visibility hidden does NOT re-request lock
  await handleVisibilityChange('hidden');
  assert.strictEqual(requestCallCount, 2, 'Hidden visibility must not request wake lock');

  // 5. When recording stops (isLiveOrActive = false), returning to tab does NOT request wake lock
  isLiveOrActive = false;
  (activeSentinel as MockSentinel).simulateBrowserRelease();
  await handleVisibilityChange('visible');
  assert.strictEqual(requestCallCount, 2, 'Idle session must not re-acquire wake lock on visibilitychange');
});

test('WakeLock: handles unsupported browser environment gracefully without throwing', async () => {
  const mockNavigatorWithoutWakeLock: Record<string, unknown> = {};

  const requestWakeLockSafe = async () => {
    if ('wakeLock' in mockNavigatorWithoutWakeLock && mockNavigatorWithoutWakeLock.wakeLock) {
      return true;
    }
    return false;
  };

  const result = await requestWakeLockSafe();
  assert.strictEqual(result, false, 'Should return false without throwing when wakeLock is absent');
});

test('WakeLock: handles request rejection (e.g. low battery) without throwing unhandled error', async () => {
  const mockNavigatorWithFailingWakeLock = {
    wakeLock: {
      request: async () => {
        throw new Error('NotAllowedError: Wake lock request denied due to system battery saver');
      },
    },
  };

  let errorCaught = false;
  const requestWakeLockSafe = async () => {
    try {
      await mockNavigatorWithFailingWakeLock.wakeLock.request();
    } catch {
      errorCaught = true;
    }
  };

  await requestWakeLockSafe();
  assert.strictEqual(errorCaught, true, 'Error should be caught safely without crashing the application');
});
