// 계약 테스트: 상수 목록과 타입이 어긋나지 않는지, 명명 규칙이 지켜지는지 고정한다.
import { describe, it, expect } from 'vitest';
import { FakeEngine } from '../src/testing/index.ts';
import {
  APP_CRASH_KINDS, APP_PERMISSIONS, APP_PERMISSION_STATES, type DeviceLogsResult, RUN_EVENT_TYPES, DEVICE_RPC_METHODS, ATTEMPT_RESULTS, CACHE_DECISIONS, NETWORK_MODES,
  capabilitiesOf, type ActResult, type Engine, type RunEvent, type ForegroundAppResult, type SettledScreen,
  DEVICE_CONNECTION_STATES, DEVICE_PLATFORMS, DEVICE_BUTTONS, HELPER_STATES, type DeviceInfo, type DeviceRpcParams, type SnapshotResult,
} from '../src/index.ts';

describe('protocol 계약', () => {
  it('이벤트 타입 목록은 중복이 없고 "<entity>.<verb>" 형식이다', () => {
    expect(new Set(RUN_EVENT_TYPES).size).toBe(RUN_EVENT_TYPES.length);
    for (const t of RUN_EVENT_TYPES) expect(t).toMatch(/^(run|attempt|step|finding|explore)\.[a-z]+$/); // finding·explore: 탐색(spec 0003)
  });

  it('디바이스 RPC 메서드는 중복이 없고 device.* 또는 devices.list, server.* 이다', () => {
    expect(new Set(DEVICE_RPC_METHODS).size).toBe(DEVICE_RPC_METHODS.length);
    for (const m of DEVICE_RPC_METHODS) expect(m).toMatch(/^(device\.[a-z.]+|devices\.list|server\.[a-z]+)$/);
  });

  it('상태 상수는 spec의 값과 일치한다', () => {
    expect(ATTEMPT_RESULTS).toEqual(['passed', 'failed', 'blocked', 'skipped']);
    expect(CACHE_DECISIONS).toEqual(['replayed', 'handed-off', 'recorded', 'live']);
    expect(NETWORK_MODES).toEqual(['direct', 'capture', 'mock']);
  });

  it('capability는 구현된 선택 메서드로만 결정된다', () => {
    const base: Engine = {
      name: 'fake', spiVersion: 1, actions: ['tap'],
      observe: async () => ({ root: { ref: '@e0', role: 'root' } }),
      locate: async () => [],
      perform: async () => {},
    };
    expect(capabilitiesOf(base)).toEqual([]);
    expect(capabilitiesOf({ ...base, performAt: async () => {} })).toEqual(['pointer']);
  });

  it('run.started 는 targetId 만 필수이고 cycleId/deviceId 는 선택이다 (로컬 실행에는 Cycle 이 없다)', () => {
    const local: RunEvent = { schema: 1, eventId: 'e0', runId: 'r1', at: '2026-11-07T00:00:00Z', type: 'run.started', targetId: 'fake' };
    expect(local.type).toBe('run.started');
    expect('cycleId' in local).toBe(false);
  });

  it('attempt.finished 이벤트는 result 필드가 필수다', () => {
    const ev: RunEvent = {
      schema: 1, eventId: 'e1', runId: 'r1', at: '2026-11-07T00:00:00Z',
      type: 'attempt.finished', attemptId: 'a1', result: 'passed', artifacts: [],
    };
    expect(ev.type).toBe('attempt.finished');
  });
});

describe('디바이스 RPC 응답 계약', () => {
  it('devices.list 원소(DeviceInfo)는 id/platform/model/osVersion/state 가 필수이고 stateDetail/caTrusted 는 선택이다', () => {
    // 스펙의 예시 응답. 필드가 빠지거나 이름이 바뀌면 여기서 컴파일 오류가 난다.
    const minimal: DeviceInfo = { id: 'R3CX', platform: 'android', model: 'SM-F936N', osVersion: '14', state: 'device' };
    const blocked: DeviceInfo = { ...minimal, state: 'unauthorized', stateDetail: '기기 화면에서 "USB 디버깅 허용"을 승인하세요.' };
    expect(Object.keys(minimal).sort()).toEqual(['id', 'model', 'osVersion', 'platform', 'state']);
    expect(blocked.stateDetail).toContain('USB 디버깅 허용');
  });

  it('연결 상태와 플랫폼 상수는 spec 의 값과 일치한다', () => {
    expect(DEVICE_CONNECTION_STATES).toEqual(['device', 'connecting', 'unauthorized', 'offline']);
    expect(DEVICE_PLATFORMS).toEqual(['android', 'ios', 'web']); // web: 브라우저 슬롯(spec 0004)
  });
});

describe('디바이스 RPC 파라미터 계약', () => {
  it('좌표 파라미터는 x/y, 스와이프는 fromX/fromY/toX/toY camelCase 이며 durationMs 는 선택이다', () => {
    const tap: DeviceRpcParams['device.io.tap'] = { deviceId: 'D', x: 1, y: 2 };
    const swipe: DeviceRpcParams['device.io.swipe'] = { deviceId: 'D', fromX: 0, fromY: 100, toX: 0, toY: 10 };
    const withDuration: DeviceRpcParams['device.io.swipe'] = { ...swipe, durationMs: 300 };
    expect(Object.keys(tap).sort()).toEqual(['deviceId', 'x', 'y']);
    expect(Object.keys(swipe).sort()).toEqual(['deviceId', 'fromX', 'fromY', 'toX', 'toY']);
    expect(withDuration.durationMs).toBe(300);
    const held: DeviceRpcParams['device.io.swipe'] = { ...swipe, durationMs: 300, holdMs: 150 }; // 떼기 전에 멈춤(선택)
    expect(held.holdMs).toBe(150);
  });

  it('하드웨어 버튼 이름 목록은 spec 의 값과 일치하고, 기기 호출 파라미터는 모두 deviceId 를 가진다', () => {
    expect(DEVICE_BUTTONS).toEqual(['home', 'back', 'power', 'volume_up', 'volume_down']);
    const keys: DeviceRpcParams['device.io.keys'] = { deviceId: 'D', keys: ['KEYCODE_ENTER'] };
    const launch: DeviceRpcParams['device.apps.launch'] = { deviceId: 'D', appId: 'com.example' };
    const url: DeviceRpcParams['device.url'] = { deviceId: 'D', url: 'myapp://home' };
    for (const p of [keys, launch, url]) expect(p.deviceId).toBe('D');
  });
});

describe('DeviceInfo.inUse 계약', () => {
  it('기기를 소유한 노드가 Run 이 그 기기를 쓰는 중이면 inUse: true — Studio 가 화면 갱신을 늦추고 세션을 막는다(같은 기기 줄 경합으로 재생 act 7초 → 100초+)', () => {
    const d: DeviceInfo = { id: 'D', platform: 'android', model: 'M', osVersion: '14', state: 'device', inUse: true };
    expect(d.inUse).toBe(true);
  });
});

describe('device.apps.foreground 계약', () => {
  it('파라미터는 deviceId, 결과는 앞 화면 앱의 패키지(모르면 null) — 화면 트리에 resource-id 가 없는 앱(지도 등)도 알 수 있게 기기에 직접 묻는다', () => {
    expect(DEVICE_RPC_METHODS).toContain('device.apps.foreground');
    const p: DeviceRpcParams['device.apps.foreground'] = { deviceId: 'D' };
    const known: ForegroundAppResult = { appId: 'com.google.android.apps.maps' };
    const unknown: ForegroundAppResult = { appId: null };
    expect([p.deviceId, known.appId, unknown.appId]).toEqual(['D', 'com.google.android.apps.maps', null]);
  });
});

describe('앱 사전 상태 계약 (데이터 지우기·권한)', () => {
  it('권한은 플랫폼 공통 이름, 상태는 allow·deny·ask', () => {
    expect(DEVICE_RPC_METHODS).toEqual(expect.arrayContaining(['device.apps.clear', 'device.apps.permissions']));
    expect(APP_PERMISSION_STATES).toEqual(['allow', 'deny', 'ask']);
    expect(APP_PERMISSIONS).toEqual(['camera', 'microphone', 'location', 'contacts', 'calendar', 'photos', 'bluetooth', 'notifications', 'phone']);
    const p: DeviceRpcParams['device.apps.permissions'] = { deviceId: 'D', appId: 'com.shop', permissions: { camera: 'allow' } };
    expect(p.permissions).toEqual({ camera: 'allow' });
  });
});

describe('device.logs 계약 (실패를 설명하는 앱 로그·크래시)', () => {
  it('구간은 시각이 아니라 길이(sinceMs)이고, 결과는 그 앱의 크래시와 로그다', () => {
    expect(DEVICE_RPC_METHODS).toContain('device.logs');
    const p: DeviceRpcParams['device.logs'] = { deviceId: 'D', appId: 'com.shop', sinceMs: 5000 };
    const r: DeviceLogsResult = { appId: 'com.shop', crashes: [{ kind: 'crash', summary: 'NPE', detail: 'stack' }], text: '', truncated: false };
    expect(Object.keys(p).sort()).toEqual(['appId', 'deviceId', 'sinceMs']);
    expect(APP_CRASH_KINDS).toEqual(['crash', 'anr']);
    expect(Object.keys(r).sort()).toEqual(['appId', 'crashes', 'text', 'truncated']);
  });
});

describe('DeviceInfo.helper 계약 (온디바이스 헬퍼 상태)', () => {
  it('헬퍼 상태는 not-installed/disabled/unreachable/ready 이고 ready 가 아니면 detail 로 원인을 준다', () => {
    // pending: 온보딩이 아직 끝나지 않음. 러너는 ready 외의 모든 값(없음 포함)을 "사용 불가" 로 본다.
    expect(HELPER_STATES).toEqual(['pending', 'not-installed', 'disabled', 'unreachable', 'ready']);
    const ready: DeviceInfo = { id: 'D', platform: 'android', model: 'M', osVersion: '14', state: 'device', helper: { state: 'ready', version: '0.1.0' } };
    const off: DeviceInfo = { ...ready, helper: { state: 'disabled', detail: '접근성 서비스가 꺼져 있음' } };
    expect(ready.helper?.state).toBe('ready');
    expect(off.helper?.detail).toContain('접근성');
  });
});

describe('device.snapshot 계약 (스크린샷·트리 원자 캡처)', () => {
  it('메서드 목록에 있고, 결과는 screenshot/root/atomic/capturedAt 을 가지며 원자성이 깨지면 detail 로 이유를 준다', () => {
    expect(DEVICE_RPC_METHODS).toContain('device.snapshot');
    // 화면 키보드 표시 여부(agent 의 키보드 Incident 복구가 근거로 쓴다). 결과 { shown: boolean | null }, null 은 모름
    expect(DEVICE_RPC_METHODS).toContain('device.io.keyboard');
    // 상태 표시줄·내비게이션 막대의 자리(스크린샷 비교가 덮는다, spec 0006). 결과 { system: SystemUi | null }, null 은 모름
    expect(DEVICE_RPC_METHODS).toContain('device.screen.system');
    const atomic: SnapshotResult = {
      screenshot: { format: 'png', base64: 'iVBORw0KGgo=' },
      root: { ref: '@e0', role: 'group' },
      atomic: true,
      capturedAt: '2026-11-07T00:00:00.000Z',
    };
    const fallback: SnapshotResult = { ...atomic, atomic: false, detail: 'takeScreenshot 호출 간격 제한' };
    expect(Object.keys(atomic).sort()).toEqual(['atomic', 'capturedAt', 'root', 'screenshot']);
    expect(fallback.detail).toBeDefined();
    const p: DeviceRpcParams['device.snapshot'] = { deviceId: 'D' };
    expect(p.deviceId).toBe('D');
  });
});

describe('조작과 화면을 한 번에 (device.io.act·device.capture·Engine.act, spec 0011)', () => {
  it('누를 것을 자리와 함께 보내고, 결과는 했다·화면이 바뀌어 안 했다·기기가 거부했다로 갈린다', () => {
    expect(DEVICE_RPC_METHODS).toEqual(expect.arrayContaining(['device.io.act', 'device.capture']));
    const p: DeviceRpcParams['device.io.act'] = { deviceId: 'D', act: { kind: 'tap', expect: { role: 'button', name: '담기', rect: { x: 0, y: 0, width: 10, height: 10 } } }, changeMs: 1000, quietMs: 150, totalMs: 4000 };
    const done: ActResult = { outcome: 'done', root: { ref: '@e0', role: 'root' }, app: 'com.shop', keyboardShown: false, changed: true, changedAfterMs: 120, captureId: 1 };
    const moved: ActResult = { outcome: 'moved', root: { ref: '@e0', role: 'root' }, changed: true };
    const refused: ActResult = { outcome: 'refused', detail: '제스처가 취소됨' };
    const c: DeviceRpcParams['device.capture'] = { deviceId: 'D', id: 1 };
    expect(Object.keys(p).sort()).toEqual(['act', 'changeMs', 'deviceId', 'quietMs', 'totalMs']);
    expect([done, moved, refused].map((r) => r.outcome)).toEqual(['done', 'moved', 'refused']);
    expect(c.id).toBe(done.captureId);
  });

  it('Engine.act 는 선택이고, 못 하면 undefined 다(부르는 쪽이 perform·observe 로 한다). 성능의 길이라 capability 로 세지 않는다', async () => {
    const base: Engine = { name: 'fake', spiVersion: 1, actions: ['tap'], observe: async () => ({ root: { ref: '@e0', role: 'root' } }), locate: async () => [], perform: async () => {} };
    const seen: SettledScreen = { root: { ref: '@e0', role: 'root' }, foreground: { app: 'com.shop' }, outcome: 'done', changed: false };
    const able: Engine = { ...base, act: async (what) => (what.action === 'back' ? undefined : seen) };
    expect(await able.act!({ action: 'tap', ref: '@e1' })).toBe(seen);
    expect(await able.act!({ action: 'back' })).toBeUndefined();
    expect(capabilitiesOf(able)).toEqual(capabilitiesOf(base));
  });
});

describe('Engine.observe 옵션 계약', () => {
  it('observe 는 기본적으로 트리만 주고, pixels 를 요청했을 때만 pixels 와 atomic 여부를 준다', async () => {
    const engine: Engine = {
      name: 'fake', spiVersion: 1, actions: ['tap'],
      observe: async (options) => options?.pixels
        ? { root: { ref: '@e0', role: 'root' }, pixels: new Uint8Array([0x89]), atomic: true }
        : { root: { ref: '@e0', role: 'root' } },
      locate: async () => [],
      perform: async () => {},
    };
    const plain = await engine.observe();
    expect(plain.pixels).toBeUndefined();
    const withPixels = await engine.observe({ pixels: true });
    expect(withPixels.pixels?.length).toBe(1);
    expect(withPixels.atomic).toBe(true);
  });

  it('still 은 그림을 어떻게 찍을지만 정한다: 돌려주는 모양은 pixels 만 준 것과 같고, 혼자 주면 그림이 없다(spec 0006)', async () => {
    const engine = new FakeEngine({ root: { ref: '@e0', role: 'root' } });
    expect(await engine.observe({ pixels: true, still: true })).toEqual(await engine.observe({ pixels: true }));
    expect(await engine.observe({ still: true })).not.toHaveProperty('pixels');
    expect(engine.stillCalls).toBe(1);
    // 막대가 그림에 없는 엔진은 system 을 달라고 해도 싣지 않는다
    expect(await engine.observe({ pixels: true, system: true })).not.toHaveProperty('system');
  });

  it('foreground 를 요청했을 때만 앞 화면 앱·키보드를 주고, 모르는 것은 뺀다(screen-vision 05: 그림을 보내도 되는 화면인지 정한다)', async () => {
    const engine = new FakeEngine({ root: { ref: '@e0', role: 'root' } });
    expect(await engine.observe({ pixels: true })).not.toHaveProperty('foreground');
    expect((await engine.observe({ pixels: true, foreground: true })).foreground).toEqual({ keyboardShown: false }); // 연 앱이 없으면 app 을 모른다
    await engine.session!.open('com.example.app');
    expect((await engine.observe({ pixels: true, foreground: true })).foreground).toEqual({ app: 'com.example.app', keyboardShown: false });
  });
});
