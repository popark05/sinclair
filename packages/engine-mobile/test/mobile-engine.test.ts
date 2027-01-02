// engine-mobile 고유 동작: ref 재매핑, rect 안정화 대기, 액션 → 디바이스 RPC 매핑, 오류 변환, pixels 요청 시에만 snapshot.
import { describe, it, expect } from 'vitest';
import { createDeviceServer, RPC_ERRORS, RpcError } from '@sinclair/device-layer';
import type { ActResult, SemanticNode } from '@sinclair/protocol';
import { createMobileEngine, rpcOverDispatcher } from '../src/index.ts';
import { ScenarioBackend } from './scenario-backend.ts';

function setup(opts: { stabilityTimeoutMs?: number; stabilityPollMs?: number; settleChangeMs?: number; launchSettleMs?: number; blankWaitMs?: number } = {}) {
  const backend = new ScenarioBackend();
  // 가짜 앱은 testId 에 패키지가 없어 '이미 떠 있음' 을 모른다: 실행 대기 상한을 짧게(실행 대기 자체는 그 테스트가 기본값으로 본다)
  const engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([backend])), { deviceId: 'PHONE1', appId: 'com.example.app', launchSettleMs: 200, ...opts });
  return { backend, engine };
}

describe('createMobileEngine', () => {
  it('diagnostics 는 마지막으로 연 앱의 로그를 묻는다(열다 죽은 앱 포함). 아무 앱도 안 열었으면 묻지 않는다', async () => {
    const { backend, engine } = setup();
    const asked: unknown[] = [];
    backend.logs = async (_id, appId, sinceMs) => { asked.push([appId, sinceMs]); return { appId, crashes: [], text: '', truncated: false }; };
    expect(await engine.diagnostics!({ sinceMs: 10 })).toBeUndefined();
    await engine.session!.open();
    await engine.diagnostics!({ sinceMs: 20 });
    await engine.session!.restart('com.other');
    await engine.diagnostics!({ sinceMs: 30 });
    expect(asked).toEqual([['com.example.app', 20], ['com.other', 30]]);
  });

  it('observe 는 기본적으로 dump.ui 만 쓰고, pixels 를 요청하면 snapshot 으로 atomic 을 함께 준다', async () => {
    const { backend, engine } = setup();
    const plain = await engine.observe();
    expect(plain.pixels).toBeUndefined();
    expect(backend.calls).toEqual([]);
    const px = await engine.observe({ pixels: true });
    expect(Array.from(px.pixels!.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(px.atomic).toBe(true);
  });

  it('foreground 는 스냅샷을 찍은 뒤에 기기에 묻고, 기기가 모르면 뺀다(screen-vision 05)', async () => {
    const { backend, engine } = setup();
    const order: string[] = [];
    const snapshot = backend.snapshot.bind(backend);
    backend.snapshot = async () => { order.push('snapshot'); return snapshot(); };
    expect((await engine.observe({ pixels: true, foreground: true })).foreground).toEqual({}); // 앱·키보드를 모르는 기기
    order.length = 0;
    Object.assign(backend, { foregroundApp: async () => { order.push('foreground'); return 'com.example.app'; }, keyboardShown: async () => { order.push('keyboard'); return true; } });
    expect((await engine.observe({ pixels: true, foreground: true })).foreground).toEqual({ app: 'com.example.app', keyboardShown: true });
    expect(order[0]).toBe('snapshot');
    expect(await engine.observe({ pixels: true })).not.toHaveProperty('foreground');
    // 물어보다 실패하면 모르는 것으로(그림을 보내지 않는 쪽)
    Object.assign(backend, { foregroundApp: async () => { throw new Error('끊김'); } });
    expect((await engine.observe({ foreground: true })).foreground).toEqual({ keyboardShown: true });
  });

  it('system 은 스냅샷 뒤에 막대의 자리를 묻고, 모르는 기기면 unsupported-action(덮지 않은 시계로 견주지 않게, spec 0006)', async () => {
    const { backend, engine } = setup();
    await expect(engine.observe({ pixels: true, system: true })).rejects.toMatchObject({ code: 'unsupported-action' });
    const order: string[] = [];
    const snapshot = backend.snapshot.bind(backend);
    const system = { platform: 'android' as const, screen: { width: 1080, height: 2340 }, bars: [{ x: 0, y: 0, width: 1080, height: 84 }] };
    Object.assign(backend, { snapshot: async () => { order.push('snapshot'); return snapshot(); }, systemUi: async () => { order.push('system'); return system; } });
    expect((await engine.observe({ pixels: true, system: true })).system).toEqual(system);
    expect(order).toEqual(['snapshot', 'system']);
    expect(await engine.observe({ pixels: true })).not.toHaveProperty('system');
  });

  it('screenReads 는 기기에 화면을 물은 횟수: 관찰·스냅샷마다 1. 바로 앞에서 읽은 화면은 위치 확인의 첫 표본이 되어, 화면이 바뀌는 탭은 위치 확인 1 + 전환 대기 2', async () => {
    const { engine } = setup();
    await engine.observe();
    await engine.observe({ pixels: true });
    expect(engine.screenReads!()).toBe(2);
    const [btn] = await engine.locate({ role: 'button', name: '로그인' });
    const before = engine.screenReads!();
    await engine.perform(btn!.ref, 'tap');
    expect(engine.screenReads!() - before).toBe(3);
  });

  it('앞에서 읽은 화면이 오래됐거나 그 사이 입력이 있었으면 위치 확인을 처음부터 새로 읽는다', async () => {
    const reads = async (between: (e: ReturnType<typeof setup>['engine']) => Promise<unknown>) => {
      const { engine } = setup();
      const [btn] = await engine.locate({ role: 'button', name: '로그인' });
      await between(engine);
      const before = engine.screenReads!();
      await engine.perform(btn!.ref, 'tap');
      return engine.screenReads!() - before;
    };
    expect(await reads(() => new Promise((r) => setTimeout(r, 400)))).toBe(4);
    expect(await reads((e) => e.keyboard!.press('Tab'))).toBe(4);
  });

  describe('탭 뒤 화면 본문이 아직 비어 있으면 내용이 뜰 때까지 기다린다', () => {
    const R = (y: number, height: number) => ({ x: 0, y, width: 1080, height });
    const frame = (...children: SemanticNode[]): SemanticNode => ({ ref: '@e0', role: 'root', rect: R(0, 2400), children: [{ ref: '@b', role: 'button', name: '뒤로', rect: R(80, 100) }, ...children] });
    const web = (...children: SemanticNode[]): SemanticNode => frame({ ref: '@w', role: 'webview', rect: R(200, 2000), children }, { ref: '@c', role: 'button', name: '닫기', rect: R(2250, 100) });
    const loaded = web({ ref: '@t', role: 'text', text: '차량 상태가 양호합니다', rect: R(300, 80) }, { ref: '@g', role: 'button', name: '정비 이력', rect: R(500, 100) });
    /** 로그인 탭 뒤 dump 마다 stages 의 화면을 차례로(각각 몇 번) 보여 준다 */
    const tapThrough = async (stages: Array<[SemanticNode, number]>, opts = {}) => {
      const { backend, engine } = setup({ blankWaitMs: 1500, ...opts });
      const [btn] = await engine.locate({ role: 'button', name: '로그인' });
      const real = backend.dumpUi.bind(backend); const tap = backend.tap.bind(backend); let tapped = false;
      backend.tap = async (id, p) => { tapped = true; await tap(id, p); };
      backend.dumpUi = async () => {
        if (!tapped) return real();
        backend.dumps++;
        const s = stages[0]!; if (stages.length > 1 && --s[1] < 0) stages.shift();
        return structuredClone(stages[0]![0]);
      };
      const t0 = Date.now(); await engine.perform(btn!.ref, 'tap');
      return { engine, backend, ms: Date.now() - t0, last: JSON.stringify((await engine.observe()).root) };
    };
    it('머리글만 있는 틀 → 빈 WebView → 로딩 글 하나 → 내용', async () => {
      const r = await tapThrough([[frame(), 3], [web(), 3], [web({ ref: '@l', role: 'text', text: '처리하고 있습니다', rect: R(900, 80) }), 3], [loaded, 0]]);
      expect(r.last).toContain('양호합니다');
      expect(r.backend.dumps).toBeGreaterThanOrEqual(12);
    });
    it('끝내 비어 있으면 상한에서 끝나고, 내용 있는 화면을 볼 때까지 다시 기다리지 않는다', async () => {
      const stages: Array<[SemanticNode, number]> = [[web(), 0]];
      const r = await tapThrough(stages);
      expect(r.ms).toBeGreaterThanOrEqual(1400);
      // 이번에도 바뀌었지만 여전히 빈 화면
      r.backend.tap = async () => { stages[0] = [web({ ref: '@v', role: 'view', name: '', testId: 'canvas', rect: R(300, 900) }), 0]; };
      const t0 = Date.now(); await r.engine.perform('@c', 'tap');
      expect(Date.now() - t0).toBeLessThan(1000);
    });
    const bare = (role: string): SemanticNode => ({ ref: '@e0', role: 'root', rect: R(0, 2000), children: [{ ref: '@l', role, name: '로딩중 입니다.', rect: R(0, 2000) }] });
    it('WebView 가 없어도 조작할 것 없이 글 하나뿐인 화면은 로딩으로 보고 내용을 기다린다(실기: 화면 전체 크기 묶음)', async () => {
      const r = await tapThrough([[bare('group'), 8], [loaded, 0]], { blankWaitMs: 4000 });
      expect(r.last).toContain('양호합니다');
    });
    it('화면을 다 덮은 이름 있는 묶음 위에 머리글 자리의 배너만 있으면 아직 로딩이다(실기: 9초)', async () => {
      const cover = (y: number): SemanticNode => ({ ref: '@e0', role: 'root', rect: R(0, 2400), children: [{ ref: '@l', role: 'group', name: 'Loading, please wait.', rect: R(0, 2400), children: [{ ref: '@n', role: 'button', rect: R(y, 120), children: [{ ref: '@nt', role: 'text', text: '최신 정보를 가져오는 중', rect: R(y + 30, 40) }] }] }] });
      expect((await tapThrough([[cover(240), 25], [loaded, 0]], { blankWaitMs: 2000 })).last).toContain('양호합니다'); // 보통 상한보다 오래
      expect((await tapThrough([[cover(1200), 0]], { blankWaitMs: 2000 })).ms).toBeLessThan(700); // 가운데 버튼이 있으면 내용이다
      const empty = frame({ ref: '@t', role: 'text', text: '알림이 없습니다', rect: R(1100, 60) });
      expect((await tapThrough([[empty, 0]], { blankWaitMs: 2000 })).ms).toBeLessThan(700); // 빈 목록 안내는 덮은 것이 아니다
    }, 15_000);
    it('끝내 글 하나뿐인 화면(완료 안내)은 상한에서 끝나고, 사진 한 장은 짧게만 기다린다', async () => {
      const done = await tapThrough([[bare('text'), 0]], { blankWaitMs: 2200 });
      expect(done.ms).toBeGreaterThanOrEqual(2100);
      expect(done.ms).toBeLessThan(3500);
      expect((await tapThrough([[bare('image'), 0]], { blankWaitMs: 6000 })).ms).toBeLessThan(2200);
    });
    it('앱을 켠 뒤에는 머리글에만 글이 있는 시작 화면이 오래 머물러도 실행 상한까지 기다린다(실기: 약 4초)', async () => {
      const { backend, engine } = setup({ launchSettleMs: 6_000 });
      const splash: SemanticNode = { ref: '@e0', role: 'root', rect: R(0, 2000), children: [{ ref: '@s', role: 'button', rect: R(100, 80), children: [{ ref: '@st', role: 'text', text: 'PRODUCTION', rect: R(110, 40) }] }] };
      let at = 0; const launch = backend.launchApp.bind(backend); const real = backend.dumpUi.bind(backend);
      backend.launchApp = async (...a: Parameters<typeof launch>) => { at = Date.now(); await launch(...a); };
      backend.dumpUi = async () => !at ? real() : structuredClone(Date.now() - at < 2_500 ? splash : Date.now() - at < 3_300 ? bare('group') : loaded);
      await engine.session!.restart();
      expect(JSON.stringify((await engine.observe()).root)).toContain('양호합니다');
      expect(Date.now() - at).toBeLessThan(4_800);
    });
    /** 켠 뒤 ms 까지 first, 그 뒤 내용. 켤 때마다 다시 */
    const launching = (first: SemanticNode, ms: number) => {
      const { backend, engine } = setup({ launchSettleMs: 3_000, blankWaitMs: 300 });
      let at = 0; const launch = backend.launchApp.bind(backend); const real = backend.dumpUi.bind(backend);
      backend.launchApp = async (...a: Parameters<typeof launch>) => { at = Date.now(); await launch(...a); };
      let stuck: SemanticNode | undefined;
      backend.dumpUi = async () => stuck ?? (!at ? real() : structuredClone(Date.now() - at < ms ? first : loaded));
      return { backend, engine, stick: (s?: SemanticNode) => { stuck = s; } };
    };
    const screen = async (engine: ReturnType<typeof setup>['engine']) => JSON.stringify((await engine.observe()).root);
    it('앱을 켜는 사이 활성 창이 없는 순간(노드 하나, 크기 모름)은 첫 화면이 아니다(실기: 에이전트가 뒤로를 눌렀다)', async () => {
      const s = launching({ ref: '@e0', role: 'root', name: '(활성 창 없음)' }, 1_800);
      await s.engine.session!.restart();
      expect(await screen(s.engine)).toContain('양호합니다');
    });
    it('켜기 직전에도 활성 창이 없었으면 비교할 화면이 없는 것이다: 안 바뀌었다고 끝내지 않는다', async () => {
      const none: SemanticNode = { ref: '@e0', role: 'root', name: '(활성 창 없음)' };
      const s = launching(none, 2_500);
      s.backend.terminateApp = async () => s.stick(none);
      const launch = s.backend.launchApp.bind(s.backend);
      s.backend.launchApp = async (...a: Parameters<typeof launch>) => { s.stick(); await launch(...a); };
      await s.engine.session!.restart();
      expect(await screen(s.engine)).toContain('양호합니다');
    });
    it('앞 화면이 끝내 비어 있었어도 앱을 새로 켜면 다시 기다린다(실기: 빈 WebView 뒤에 켠 앱의 시작 화면을 넘겼다)', async () => {
      const s = launching(frame(), 1_200);
      await s.engine.session!.restart();
      const [b] = await s.engine.locate({ name: '정비 이력' });
      s.backend.tap = async () => s.stick(web());
      await s.engine.perform(b!.ref, 'tap'); // 상한까지 비어 있다
      s.backend.terminateApp = async () => s.stick();
      await s.engine.session!.restart();
      expect(await screen(s.engine)).toContain('양호합니다');
    }, 15_000);
    const full = (...children: SemanticNode[]): SemanticNode => ({ ref: '@e0', role: 'root', rect: R(0, 2400), children });
    const text = (t: string, y: number): SemanticNode => ({ ref: '@t', role: 'text', text: t, rect: R(y, 80) });
    it('진행 표시(Android ProgressBar 는 slider 로 온다)가 있거나 묶음 이름과 자식 글자가 같아도 로딩 화면이다', async () => {
      const progress = full({ ref: '@p', role: 'slider', value: '0.0', rect: R(1100, 100) }, text('잠시만요', 1250));
      const twice = full({ ref: '@g', role: 'group', name: '잠시만요', rect: R(0, 2400), children: [text('잠시만요', 1250)] });
      const cover = full({ ref: '@b', role: 'button', name: '배너', rect: R(200, 100) }, { ...twice.children![0]!, children: [...twice.children![0]!.children!, progress.children![0]!] });
      for (const s of [progress, twice, cover]) expect((await tapThrough([[s, 6], [loaded, 0]])).last).toContain('양호합니다');
    });
    it('조작할 것이 있거나 글이 둘이거나 화면을 덮지 않는 작은 창(말풍선)이거나 움직일 수 있는 슬라이더가 있으면 더 기다리지 않는다', async () => {
      const oneButton = full(text('완료되었습니다', 1100), { ref: '@b', role: 'button', name: '확인', rect: R(2200, 100) });
      const emptyList = full(text('알림', 100), text('새 알림이 없습니다', 1100));
      const bubble: SemanticNode = { ref: '@e0', role: 'root', rect: { x: 200, y: 900, width: 600, height: 200 }, children: [{ ref: '@t', role: 'text', text: '여기를 눌러 보세요', rect: { x: 220, y: 1000, width: 560, height: 80 } }] };
      const seekBar = full({ ref: '@s', role: 'slider', value: '0.0', adjustable: true, rect: R(1100, 100) });
      for (const s of [oneButton, emptyList, bubble, seekBar]) expect((await tapThrough([[s, 0]])).ms).toBeLessThan(700);
    });
    it('본문이 있는 화면은 더 기다리지 않는다', async () => {
      expect((await tapThrough([[loaded, 0]])).ms).toBeLessThan(700);
    });
  });

  it('앞에서 읽은 화면에 없던 노드도 새로 읽어 찾고, 그 화면과 자리가 다르면 멈출 때까지 기다린다', async () => {
    const { backend, engine } = setup();
    const at = (y: number, hidden = false): SemanticNode => ({ ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children: hidden ? [] : [{ ref: '@e1', role: 'button', name: '확인', rect: { x: 0, y, width: 100, height: 100 } }] });
    backend.setScreen(at(300));
    const [ok] = await engine.locate({ name: '확인' });
    backend.setScreen(at(900)); // 읽은 뒤에 옮겨 갔다
    await engine.perform(ok!.ref, 'tap');
    expect(backend.calls).toEqual(['tap 50,950']);
    backend.setScreen(at(0, true));
    await engine.observe();
    backend.setScreen(at(500)); // 잠깐 사라졌다 돌아왔다
    await engine.perform(ok!.ref, 'tap');
    expect(backend.calls.at(-1)).toBe('tap 50,550');
  });

  it('performAt tap 은 화면이 바뀔 때까지 기다리고, 시스템 알림창이 떠 있으면 누르지 않는다(screen-vision 08)', async () => {
    const { backend, engine } = setup();
    const [login] = await engine.locate({ role: 'button', name: '로그인' });
    backend.screenLagDumps = 3; // 탭 뒤 세 번은 옛 화면
    const r = login!.rect!;
    await engine.performAt!(r.x + r.width / 2, r.y + r.height / 2, 'tap');
    expect(await engine.locate({ role: 'button', name: '로그인' })).toEqual([]);
    const taps = backend.calls.length;
    backend.setScreen({ ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: 1080, height: 2400 }, children: [{ ref: '@d', role: 'dialog', name: '위치를 허용할까요?', testId: 'system-alert', rect: { x: 100, y: 900, width: 800, height: 400 }, children: [{ ref: '@ok', role: 'button', name: '허용', rect: { x: 100, y: 1200, width: 800, height: 100 } }] }] });
    await expect(engine.performAt!(500, 500, 'tap')).rejects.toMatchObject({ code: 'not-actionable', message: expect.stringMatching(/시스템 알림창/) });
    expect(backend.calls.length).toBe(taps);
  });

  it('perform tap 은 노드 rect 의 중심을 device.io.tap 으로 보내고, type 은 탭해 포커스한 뒤 device.io.text 를 보낸다', async () => {
    const { backend, engine } = setup();
    const [tb] = await engine.locate({ testId: 'username' });
    await engine.perform(tb!.ref, 'type', 'popark');
    expect(backend.calls).toEqual(['tap 540,360', 'text popark']);
    const [after] = await engine.locate({ testId: 'username' });
    expect(after!.value).toBe('popark');
  });

  it('type 은 입력값이 트리에 보일 때까지 기다린 뒤 끝난다: 바로 뒤 관찰에 값이 있다(값이 늦게 보이는 기기 — 실기기에서 에이전트가 빈 칸으로 보고 두 번 입력했다)', async () => {
    const { backend, engine } = setup();
    backend.textLagDumps = 3;
    const [tb] = await engine.locate({ testId: 'username' });
    await engine.perform(tb!.ref, 'type', 'popark');
    const [after] = await engine.locate({ testId: 'username' });
    expect(after!.value).toBe('popark');
    expect(backend.calls.filter((c) => c.startsWith('text'))).toEqual(['text popark']); // 다시 입력하지 않는다
  });

  it('화면을 바꾸는 탭은 바뀐 화면이 트리에 보일 때까지 기다린 뒤 끝난다: 바로 뒤 관찰이 새 화면이다(실기기에서 에이전트가 옛 화면을 보고 같은 탭을 반복했다)', async () => {
    const { backend, engine } = setup();
    backend.screenLagDumps = 3;
    const [btn] = await engine.locate({ role: 'button', name: '로그인' });
    await engine.perform(btn!.ref, 'tap');
    const after = await engine.observe();
    expect(JSON.stringify(after.root)).toContain('환영합니다');
  });

  it('앱 실행(open·restart)은 스플래시·로딩을 지나 화면이 잠잠해질 때까지 기다린다: 바로 뒤 관찰이 첫 화면이다(실기기에서 실행 직후 관찰로 사라질 노드를 탭했다)', async () => {
    const { backend, engine } = setup({ launchSettleMs: 8_000 });
    backend.launchStageDumps = 4;
    await engine.session!.restart();
    expect(JSON.stringify((await engine.observe()).root)).toContain('로그인');
    backend.launchStageDumps = 3;
    await engine.session!.open('com.example.app');
    expect(JSON.stringify((await engine.observe()).root)).toContain('로그인');
  });

  it('이미 그 앱이 화면을 차지하고 있으면(노드 resource-id 의 패키지) open 은 기다리지 않는다', async () => {
    const { backend, engine } = setup({ launchSettleMs: 8_000 });
    backend.setScreen({ ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'button', name: '검색', testId: 'com.example.app:id/search', rect: { x: 0, y: 0, width: 100, height: 100 } }] });
    const t0 = Date.now();
    await engine.session!.open('com.example.app');
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it('화면이 바뀌지 않는 탭은 변화 대기 상한(settleChangeMs) 뒤에 끝난다', async () => {
    const { engine } = setup({ settleChangeMs: 200 });
    const [tb] = await engine.locate({ testId: 'username' });
    const t0 = Date.now();
    await engine.perform(tb!.ref, 'tap');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(150);
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  describe('포커스가 늦게 옮겨오는 칸(실기 Chrome: 둘째 칸의 글자가 첫 칸에 붙었다)', () => {
    /** 첫 칸에 포커스가 있다. 둘째 칸을 탭한 뒤 lag 번 트리를 읽어야 포커스가 옮겨온다. 글자·지우기는 그때 포커스가 있는 칸으로 간다 */
    function twoFields(lag: number, names: [string, string] = ['이름', '메모']) {
      const { backend, engine } = setup({ stabilityTimeoutMs: 100, stabilityPollMs: 5, settleChangeMs: 0 });
      const values = ['하나', '둘']; let focus = 0, left = -1;
      const draw = () => backend.setScreen({ ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 1000 }, children: [0, 1].map((i) => ({ ref: `@e${i + 1}`, role: 'textbox', name: names[i]!, value: values[i]!, rect: { x: 0, y: 100 + i * 300, width: 1000, height: 100 }, ...(focus === i ? { states: { focused: true } } : {}) })) });
      draw();
      const dump = backend.dumpUi.bind(backend);
      backend.dumpUi = async () => { if (left >= 0 && left-- === 0) { focus = 1; draw(); } return dump(); };
      backend.tap = async (_, p) => { if (p.y > 300) left = lag; };
      backend.text = async (_, t) => { values[focus] += t; draw(); };
      backend.keys = async (_, k) => { values[focus] = values[focus]!.slice(0, values[focus]!.length - k.filter((x) => x === 'KEYCODE_DEL').length); draw(); };
      return { engine, values, second: async () => (await engine.locate({ role: 'textbox' }))[1]!.ref };
    }
    it('type·clear 는 포커스가 그 칸으로 온 뒤에 글자·지우기를 보낸다', async () => {
      const typed = twoFields(2);
      await typed.engine.perform(await typed.second(), 'type', '!');
      expect(typed.values).toEqual(['하나', '둘!']);
      const cleared = twoFields(2);
      await cleared.engine.perform(await cleared.second(), 'clear');
      expect(cleared.values).toEqual(['하나', '']);
    });
    it('끝내 앞 칸에 남아 있으면 보내지 않고 실패한다', async () => {
      const s = twoFields(10_000);
      await expect(s.engine.perform(await s.second(), 'type', '!')).rejects.toMatchObject({ code: 'not-actionable' });
      expect(s.values).toEqual(['하나', '둘']);
    });
    it('두 칸이 구분되지 않으면(이름이 같다) 기다리되 실패시키지는 않는다', async () => {
      const s = twoFields(2, ['칸', '칸']);
      await s.engine.perform(await s.second(), 'type', '!');
      expect(s.values).toEqual(['하나', '둘!']);
    });
  });
  it('입력값이 끝내 보이지 않아도(앱이 바꾸거나 가림) type 은 기한 뒤 실패 없이 끝난다', async () => {
    const { backend, engine } = setup({ stabilityTimeoutMs: 300 });
    backend.textLagDumps = Infinity;
    const [tb] = await engine.locate({ testId: 'username' });
    const t0 = Date.now();
    await engine.perform(tb!.ref, 'type', 'popark');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('ref 는 dump 마다 바뀔 수 있으므로 perform 은 기억한 기술자(role/testId/name)로 노드를 다시 찾는다', async () => {
    const { backend, engine } = setup();
    const [btn] = await engine.locate({ role: 'button', name: '로그인' });
    // 화면 앞쪽에 노드가 끼어들어 DFS 번호가 밀린 상황을 흉내 낸다: 같은 노드의 ref 가 바뀐다
    const launchTree = await backend.dumpUi();
    launchTree.children!.unshift({ ref: '@banner', role: 'text', text: '광고', rect: { x: 0, y: 0, width: 1080, height: 50 } });
    backend.setScreen(launchTree);
    await engine.perform(btn!.ref, 'tap');
    expect(backend.calls.at(-1)).toBe('tap 540,700');
    expect((await engine.locate({ text: '환영합니다' })).length).toBe(1);
  });

  it('노드 rect 가 움직이는 동안(애니메이션) 탭하지 않고 두 번 연속 같은 rect 가 될 때까지 기다린다', async () => {
    const { backend, engine } = setup();
    const [btn] = await engine.locate({ role: 'button', name: '로그인' });
    backend.animateButtonFor = 3;
    await engine.perform(btn!.ref, 'tap');
    expect(backend.calls.at(-1)).toBe('tap 540,700');
    expect(backend.dumps).toBeGreaterThanOrEqual(5); // locate 1 + 애니메이션 3 + 안정 확인 2
  });

  it('안정화 기한 안에 rect 가 멈추지 않으면 not-actionable 이다', async () => {
    const { backend, engine } = setup({ stabilityTimeoutMs: 100 });
    const [btn] = await engine.locate({ role: 'button', name: '로그인' });
    backend.animateButtonFor = 1_000;
    await expect(engine.perform(btn!.ref, 'tap')).rejects.toMatchObject({ code: 'not-actionable' });
  });

  it('dump 하나가 안정화 기한보다 느려도 멈춘 노드는 탭한다: 표본 하나로 움직인다고 하지 않는다(실기기 dump 1.5~3초에 기한 2초 — Studio 세션의 모든 탭이 거부됐다)', async () => {
    const { backend, engine } = setup({ stabilityTimeoutMs: 100, settleChangeMs: 0 });
    const [btn] = await engine.locate({ role: 'button', name: '로그인' });
    backend.dumpDelayMs = 150;
    await engine.perform(btn!.ref, 'tap');
    expect(backend.calls.filter((c) => c.startsWith('tap'))).toHaveLength(1);
  });

  it('느린 dump 에서도 정말 움직이는 노드는 기한 뒤 not-actionable(표본 둘 이상 비교한 뒤)', async () => {
    const { backend, engine } = setup({ stabilityTimeoutMs: 100 });
    const [btn] = await engine.locate({ role: 'button', name: '로그인' });
    backend.dumpDelayMs = 150;
    backend.animateButtonFor = 1_000;
    const before = backend.dumps;
    await expect(engine.perform(btn!.ref, 'tap')).rejects.toMatchObject({ code: 'not-actionable' });
    expect(backend.dumps - before).toBeGreaterThanOrEqual(2);
  });

  it('scroll 은 노드 안에서 swipe 하고, press 는 키코드로, keyboard/session capability 는 해당 RPC 로 간다', async () => {
    const { backend, engine } = setup();
    const [root] = await engine.locate({ role: 'root' });
    await engine.perform(root!.ref, 'scroll', 'down');
    await engine.perform(root!.ref, 'press', 'Enter');
    await engine.keyboard!.type('abc');
    await engine.keyboard!.press('Back');
    await engine.keyboard!.dismiss();
    await engine.session!.open();
    await engine.session!.restart();
    expect(backend.calls).toEqual([
      'swipe 540,2160->540,240 300', 'keys KEYCODE_ENTER', 'text abc', 'keys KEYCODE_BACK', 'button back',
      'launch com.example.app', 'terminate com.example.app', 'launch com.example.app',
    ]);
  });

  it('reset 은 지우고 → 권한을 맞추고 → 한 번 띄운다. setPermissions 는 데이터를 두고 종료·변경·실행', async () => {
    const { backend, engine } = setup();
    await engine.session!.reset(undefined, { permissions: { camera: 'deny' } });
    await engine.session!.setPermissions!({ location: 'ask' }, 'com.other');
    expect(backend.calls).toEqual([
      'clear com.example.app', 'permissions com.example.app {"camera":"deny"}', 'launch com.example.app',
      'terminate com.other', 'permissions com.other {"location":"ask"}', 'launch com.other',
    ]);
  });

  it('기기가 못 하는 요청은 unsupported-action 이고 앱을 다시 띄우지 않는다. 그 밖의 실패는 device-error', async () => {
    const { backend, engine } = setup();
    backend.clearApp = async () => { throw new RpcError(RPC_ERRORS.invalidParams, 'iPhone 에서는 앱 데이터를 지울 수 없음'); };
    await expect(engine.session!.reset()).rejects.toMatchObject({ code: 'unsupported-action', message: expect.stringContaining('지울 수 없음') });
    expect(backend.calls).toEqual([]);
    backend.clearApp = async () => { throw new RpcError(RPC_ERRORS.internal, '설치 안 됨'); };
    await expect(engine.session!.reset()).rejects.toMatchObject({ code: 'device-error' });
    delete backend.setPermissions;
    await expect(engine.session!.setPermissions!({ camera: 'allow' })).rejects.toMatchObject({ code: 'unsupported-action' });
    await expect(createMobileEngine(rpcOverDispatcher(createDeviceServer([backend])), { deviceId: 'PHONE1' }).session!.reset()).rejects.toMatchObject({ code: 'unsupported-action', message: expect.stringContaining('appId') });
  });

  it('session.restart(target) 는 그 앱을 종료하고 다시 띄운다(엔진의 기본 appId 가 아니라) — Studio 가 내보낸 테스트는 세션의 앱을 처음 상태로 시작한다', async () => {
    const { backend, engine } = setup();
    await engine.session!.restart('com.other.app');
    expect(backend.calls).toEqual(['terminate com.other.app', 'launch com.other.app']);
  });

  it('appId 없는 엔진도 restart(target) 는 된다', async () => {
    const backend = new ScenarioBackend();
    const engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([backend])), { deviceId: 'PHONE1', launchSettleMs: 200 });
    await engine.session!.restart('com.other.app');
    expect(backend.calls).toEqual(['terminate com.other.app', 'launch com.other.app']);
    await expect(engine.session!.restart()).rejects.toMatchObject({ code: 'unsupported-action' });
  });

  it('session.home() 은 홈 버튼을 두 번 누른다: 앱에서 누르면 마지막에 보던 페이지로, 홈에서 한 번 더 누르면 첫 페이지로 간다', async () => {
    const { backend, engine } = setup();
    await engine.session!.home!();
    expect(backend.calls).toEqual(['button home', 'button home']);
    expect(await engine.locate({ role: 'button', name: '설정' })).toHaveLength(1);
  });

  it('keyboard.shown 은 device.io.keyboard 를 묻고, 모르면(null) false — 근거 없이 키보드를 내리지 않게', async () => {
    const { backend, engine } = setup();
    expect(await engine.keyboard!.shown!()).toBe(false); // 시나리오 백엔드는 모른다
    backend.keyboardShown = async () => true;
    expect(await engine.keyboard!.shown!()).toBe(true);
  });

  it('디바이스 레이어 오류는 EngineError 로 바뀌고 기기 id 가 남는다', async () => {
    const engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([new ScenarioBackend('OTHER')])), { deviceId: 'MISSING' });
    await expect(engine.observe()).rejects.toMatchObject({ code: 'device-unavailable', message: expect.stringContaining('MISSING') });
  });

  it('헬퍼 없음(-32002)도 device-unavailable 이고, 화면이 바뀌어 사라진 ref 는 not-found 다', async () => {
    const noHelper = createMobileEngine({ call: async () => { throw new (await import('../src/index.ts')).DeviceRpcError(-32002, '헬퍼 사용 불가(not-installed)'); } }, { deviceId: 'PHONE1' });
    await expect(noHelper.locate({ role: 'button' })).rejects.toMatchObject({ code: 'device-unavailable', message: expect.stringContaining('PHONE1') });

    const { engine } = setup();
    const [login] = await engine.locate({ role: 'button', name: '로그인' });
    await engine.perform(login!.ref, 'tap'); // 홈 화면으로 전환
    await expect(engine.perform(login!.ref, 'tap')).rejects.toMatchObject({ code: 'not-found', message: expect.stringContaining(login!.ref) });
  });

  it('그 밖의 디바이스 레이어 실패는 device-error 이고, 모르는 키 이름은 unsupported-action 이다', async () => {
    const { engine } = setup();
    const [root] = await engine.locate({ role: 'root' });
    await expect(engine.perform(root!.ref, 'press', 'NoSuchKey')).rejects.toMatchObject({ code: 'unsupported-action' });
    const broken = createMobileEngine({ call: async () => { throw new (await import('../src/index.ts')).DeviceRpcError(-32603, '내부 오류'); } }, { deviceId: 'PHONE1' });
    await expect(broken.observe()).rejects.toMatchObject({ code: 'device-error', message: expect.stringContaining('내부 오류') });
  });
});

// MobAI 의 toggle(state) 에서: check 가 뒤집기라 이미 켜진 채 시작한 화면에서 꺼 버렸다
describe('check·uncheck 는 목표 상태', () => {
  const box = { role: 'checkbox', name: '자동 로그인' } as const;
  it('이미 그 상태면 탭하지 않는다', async () => {
    const { backend, engine } = setup();
    await engine.perform((await engine.locate(box))[0]!.ref, 'uncheck');
    expect(backend.calls).toEqual([]);
    await engine.perform((await engine.locate(box))[0]!.ref, 'check');
    await engine.perform((await engine.locate(box))[0]!.ref, 'check');
    expect(backend.calls.filter((c) => c.startsWith('tap'))).toHaveLength(1);
  });
  it('탭해도 상태가 바뀌지 않으면 not-actionable 이다(조용히 통과하지 않는다)', async () => {
    const { backend, engine } = setup({ stabilityTimeoutMs: 200 });
    backend.checkStuck = true;
    await expect(engine.perform((await engine.locate(box))[0]!.ref, 'check')).rejects.toMatchObject({ code: 'not-actionable', message: expect.stringContaining('켜지지') });
  });
  const at = (ref: string, y: number, over: Partial<SemanticNode>): SemanticNode => ({ ref, role: 'checkbox', rect: { x: 0, y, width: 1000, height: 100 }, ...over });
  const page = (...children: SemanticNode[]): SemanticNode => ({ ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 1000 }, children });
  it('locate 뒤 노드가 끼어 ref 가 밀려도 누른 그 체크박스의 상태를 본다', async () => {
    const { backend, engine } = setup({ stabilityTimeoutMs: 200 });
    backend.setScreen(page(at('@e1', 100, { name: '약관' }), at('@e2', 300, { name: '알림' })));
    const [n] = await engine.locate({ name: '약관' });
    backend.setScreen(page({ ref: '@e1', role: 'text', text: '배너', rect: { x: 0, y: 0, width: 1000, height: 100 } }, at('@e2', 100, { name: '약관' }), at('@e3', 300, { name: '알림' })));
    await engine.perform(n!.ref, 'check');
    expect((await engine.locate({ name: '약관' }))[0]!.states?.checked).toBe(true);
  });
  it('글자가 상태와 함께 바뀌는 토글이 여럿이면 옆 토글을 보고 실패하지 않는다', async () => {
    const { backend, engine } = setup({ stabilityTimeoutMs: 200 });
    backend.setScreen(page(at('@e1', 100, { testId: 't', text: '꺼짐' }), at('@e2', 300, { testId: 't', text: '꺼짐' })));
    const tap = backend.tap.bind(backend);
    backend.tap = async (id, p) => { await tap(id, p); backend.setScreen(page(at('@e1', 100, { testId: 't', text: '켜짐', states: { checked: true } }), at('@e2', 300, { testId: 't', text: '꺼짐' }))); };
    await engine.perform((await engine.locate({ testId: 't' }))[0]!.ref, 'check');
  });
  it('체크하면 사라지는 행(할 일 목록): 그 자리로 올라온 다른 행을 보고 실패하지 않는다', async () => {
    const { backend, engine } = setup({ stabilityTimeoutMs: 200 });
    backend.setScreen(page(at('@e1', 100, { text: '우유' }), at('@e2', 200, { text: '빵' })));
    const tap = backend.tap.bind(backend);
    backend.tap = async (id, p) => { await tap(id, p); backend.setScreen(page(at('@e1', 100, { text: '빵' }))); };
    await engine.perform((await engine.locate({ text: '우유' }))[0]!.ref, 'check');
  });
  it('라디오는 uncheck 할 수 없다(다른 항목을 골라야 꺼진다)', async () => {
    const { backend, engine } = setup();
    backend.setScreen({ ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 1000 }, children: [{ ref: '@e1', role: 'radio', name: '카드', states: { selected: true }, rect: { x: 0, y: 0, width: 100, height: 100 } }] });
    const [r] = await engine.locate({ role: 'radio' });
    await engine.perform(r!.ref, 'check'); // iOS 라디오는 selected 로 켜짐을 알린다
    expect(backend.calls).toEqual([]);
    await expect(engine.perform(r!.ref, 'uncheck')).rejects.toMatchObject({ code: 'not-actionable' });
  });
});

describe('scroll_to: 목록 안에서 완전히 보일 때까지', () => {
  /** 화면 1000x2000, 목록은 y 200~1800. 항목(높이 200) 하나가 offset 만큼 밀려 보인다. 스와이프한 만큼 움직이되 [min, max] 를 넘지 않는다 */
  function listScreen(itemY: number, limits = { min: 200, max: 3000 }) {
    const { backend, engine } = setup({ settleChangeMs: 0 });
    let y = itemY;
    const draw = (): SemanticNode => ({ ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children: [
      { ref: '@e1', role: 'list', rect: { x: 0, y: 200, width: 1000, height: 1600 }, children: [{ ref: '@e2', role: 'button', name: '약관', rect: { x: 0, y, width: 1000, height: 200 } }] },
    ] });
    backend.setScreen(draw());
    backend.onSwipe = (a, b) => { y = Math.min(limits.max, Math.max(limits.min, y + b.y - a.y)); return draw(); };
    return { backend, engine, y: () => y };
  }
  const run = async (engine: ReturnType<typeof setup>['engine']) => engine.perform((await engine.locate({ name: '약관' }))[0]!.ref, 'scroll_to');

  /** iPhone 설정 앱의 모양(실기 17.6): 목록이 화면 전체이고 내비게이션 바(y 100~200)와 탭 바(y 1850~2000)가 그 위를 덮는다. 목록 밖 노드도 트리에 있다 */
  function underBars(itemY: number) {
    const { backend, engine } = setup({ settleChangeMs: 0 });
    let y = itemY;
    const bar = (ref: string, top: number, height: number): SemanticNode => ({ ref, role: 'group', rect: { x: 0, y: top, width: 1000, height } });
    const draw = (): SemanticNode => ({ ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children: [
      { ref: '@e1', role: 'list', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children: [{ ref: '@e2', role: 'button', name: '약관', rect: { x: 0, y, width: 1000, height: 100 } }] },
      bar('@e3', 100, 100), bar('@e4', 1850, 150),
    ] });
    backend.setScreen(draw());
    backend.onSwipe = (a, b) => { y += b.y - a.y; return draw(); };
    return { backend, engine, y: () => y };
  }
  it('위·아래 바에 가려진 행은 보이는 것이 아니다: 바 밖으로 나올 때까지 민다', async () => {
    const top = underBars(120);
    await run(top.engine);
    expect(top.y()).toBeGreaterThanOrEqual(200);
    const bottom = underBars(1870);
    await run(bottom.engine);
    expect(bottom.y() + 100).toBeLessThanOrEqual(1850);
    const clear = underBars(900);
    await run(clear.engine);
    expect(clear.backend.calls).toEqual([]);
  });
  it('화면 밖 노드(iOS 트리에는 있다)를 탭하면 화면 안으로 가져온 뒤 누른다', async () => {
    const s = underBars(5000);
    await s.engine.perform((await s.engine.locate({ name: '약관' }))[0]!.ref, 'tap');
    expect(s.backend.calls.at(-1)).toBe(`tap 500,${s.y() + 50}`);
    expect(s.y()).toBeLessThan(1850);
  });

  it('이미 다 보이면 스와이프하지 않는다', async () => {
    const s = listScreen(900);
    await run(s.engine);
    expect(s.backend.calls).toEqual([]);
  });
  it('아래로 잘렸으면 다 보일 때까지 올리고, 위로 벗어났으면 내린다', async () => {
    const below = listScreen(2600);
    await run(below.engine);
    expect(below.y() + 200).toBeLessThanOrEqual(1800);
    expect(below.y()).toBeGreaterThanOrEqual(200);
    const above = listScreen(-900, { min: -3000, max: 3000 });
    await run(above.engine);
    expect(above.y()).toBeGreaterThanOrEqual(200);
    expect(above.y() + 200).toBeLessThanOrEqual(1800);
  });
  it('목록 끝이라 더 움직이지 않으면 멈춘다: 가운데가 보이면 성공, 아니면 not-actionable', async () => {
    const tail = listScreen(1650, { min: 1650, max: 3000 }); // 50 이 잘린 채 끝
    await run(tail.engine);
    expect(tail.backend.calls.length).toBe(1);
    const stuck = listScreen(1900, { min: 1900, max: 3000 });
    await expect(run(stuck.engine)).rejects.toMatchObject({ code: 'not-actionable' });
  });
  it('한 장씩 넘어가는 카드 줄은 짧게 밀면 제자리로 튕긴다: 끝으로 보지 않고 크게 한 번 더 민다(실기 iPhone 네이버 지도)', async () => {
    const { backend, engine } = setup({ settleChangeMs: 0 });
    let page = 0;
    const draw = (): SemanticNode => ({ ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children: [
      { ref: '@e1', role: 'list', rect: { x: 0, y: 500, width: 1000, height: 400 }, children: [{ ref: '@e2', role: 'button', name: '약관', rect: { x: 1020 - page * 1000, y: 500, width: 300, height: 400 } }] },
    ] });
    backend.setScreen(draw());
    backend.onSwipe = (a, b) => { if (a.x - b.x >= 500) page = 1; return draw(); };
    await run(engine);
    expect(page).toBe(1);
    expect(backend.calls.length).toBe(2);
  });
});

describe('느린 스크롤·URL·같은 기술자', () => {
  /** 펼친 Galaxy Z Fold6 의 설정 앱: 목록 아래쪽 위에 검색 막대가 떠 있다(막대는 목록보다 좁다). 막대에서 시작한 손가락은 목록을 밀지 못한다 */
  it('목록 위에 떠 있는 요소에서 스와이프를 시작하지 않는다 — 네 번 밀어도 목록이 그대로였다(실기 SM-F956N)', async () => {
    const { backend, engine } = setup({ settleChangeMs: 0 });
    backend.setScreen({ ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: 742, height: 2160 }, children: [
      { ref: '@e1', role: 'list', rect: { x: 0, y: 262, width: 742, height: 1898 }, children: [{ ref: '@e2', role: 'button', name: '행', rect: { x: 0, y: 1700, width: 742, height: 137 } }] },
      { ref: '@e3', role: 'group', rect: { x: 0, y: 262, width: 742, height: 1898 }, children: [{ ref: '@e4', role: 'button', name: '검색', rect: { x: 51, y: 1860, width: 640, height: 150 } }] },
    ] });
    for (const arg of ['down', 'up', 'down:slow']) await engine.perform('@e1', 'scroll', arg);
    const ys = backend.calls.map((c) => /swipe \d+,(\d+)->\d+,(\d+)/.exec(c)!.slice(1).map(Number));
    for (const [from, to] of ys) { expect(Math.max(from!, to!)).toBeLessThan(1860); expect(Math.abs(from! - to!)).toBeGreaterThan(900); }
  });

  it('스크롤되지 않는 작은 묶음을 scroll 하면 그것을 담은 스크롤 영역을 민다: 묶음 높이만큼만 가지 않는다', async () => {
    const { backend, engine } = setup({ settleChangeMs: 0 });
    backend.setScreen({ ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children: [
      { ref: '@e1', role: 'scrollable', rect: { x: 0, y: 0, width: 1000, height: 1800 }, children: [
        { ref: '@e2', role: 'group', rect: { x: 0, y: 1000, width: 1000, height: 200 }, children: [{ ref: '@e3', role: 'text', text: '점검 항목', rect: { x: 0, y: 1000, width: 500, height: 100 } }] },
        // 가로 카드 줄 안의 카드: 세로는 본문이, 가로는 카드 줄이 움직인다
        { ref: '@e4', role: 'list', rect: { x: 0, y: 1300, width: 1000, height: 200 }, children: [{ ref: '@e5', role: 'group', rect: { x: 0, y: 1300, width: 300, height: 200 } }] },
      ] },
      { ref: '@e6', role: 'group', rect: { x: 0, y: 1800, width: 1000, height: 200 } },
    ] });
    for (const [ref, dir] of [['@e1', 'down:slow'], ['@e2', 'down:slow'], ['@e5', 'down:slow'], ['@e4', 'right'], ['@e5', 'right'], ['@e6', 'down:slow']] as const) await engine.perform(ref, 'scroll', dir);
    const [pane, group, card, row, cardRight, bar] = backend.calls;
    expect(group).toBe(pane);
    expect(card).toBe(pane);
    expect(cardRight).toBe(row);
    expect(bar).not.toBe(pane); // 담은 스크롤 영역이 없으면 그 노드 안에서
  });

  it("scroll 'down:slow' 는 관성이 남지 않게 더 짧은 거리를 밀고 떼기 전에 멈춘다", async () => {
    const { backend, engine } = setup({ settleChangeMs: 0 });
    await engine.perform('@e0', 'scroll', 'down');
    await engine.perform('@e0', 'scroll', 'down:slow');
    const parse = (c: string) => { const m = /swipe \d+,(-?\d+)->\d+,(-?\d+) \d+(?: hold (\d+))?/.exec(c)!; return { dist: Number(m[1]) - Number(m[2]), hold: Number(m[3] ?? 0) }; };
    const [fast, slow] = backend.calls.map(parse);
    expect(slow!.dist).toBeGreaterThan(0);
    expect(slow!.dist).toBeLessThan(fast!.dist);
    expect(fast!.hold).toBe(0);
    expect(slow!.hold).toBeGreaterThanOrEqual(100); // Android 의 속도 계산 구간(100ms)보다 길어야 떼는 순간의 속도가 0 이다
  });

  /** 이름은 그대로고 자리만 바뀌는 목록(글자만 있는 행). shift 가 있으면 읽을 때마다 끝없이 움직인다 */
  const slidingList = (settleChangeMs: number) => {
    const { backend, engine } = setup({ settleChangeMs });
    const at = (y: number): SemanticNode => ({ ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children: [{ ref: '@e1', role: 'list', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children: [{ ref: '@e2', role: 'text', text: '행', rect: { x: 0, y, width: 1000, height: 100 } }] }] });
    backend.setScreen(at(1500));
    backend.onSwipe = () => at(700);
    return { backend, engine, at };
  };
  it("scroll 'down:slow' 뒤에는 노드의 자리만 바뀌어도 바뀐 것으로 본다: 새 이름이 없다고 상한까지 기다리지 않는다", async () => {
    const { engine } = slidingList(1500);
    const start = Date.now();
    await engine.perform('@e1', 'scroll', 'down:slow');
    expect(Date.now() - start).toBeLessThan(1000);
  });
  it('자리가 끝없이 바뀌는 화면(자동으로 도는 배너)에서는 상한까지만 기다린다', async () => {
    const { backend, engine, at } = slidingList(300);
    let y = 700;
    const dump = backend.dumpUi.bind(backend);
    let moving = false;
    backend.onSwipe = () => { moving = true; return at(y); };
    backend.dumpUi = async () => { if (moving) backend.setScreen(at((y -= 7))); return dump(); };
    const start = Date.now();
    await engine.perform('@e1', 'scroll', 'down:slow');
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('session.openUrl 은 device.url 로 간다', async () => {
    const { backend, engine } = setup();
    await engine.session!.openUrl!('shop://item/3');
    expect(backend.calls).toEqual(['url shop://item/3']);
  });

  it('URL 열기를 모르는 기기(iOS)는 unsupported-action 이다', async () => {
    const { backend, engine } = setup();
    backend.openUrl = async () => { throw new RpcError(RPC_ERRORS.invalidParams, 'iOS 의 URL 열기는 아직 지원하지 않음'); };
    await expect(engine.session!.openUrl!('shop://item/3')).rejects.toMatchObject({ code: 'unsupported-action' });
  });

  it('ref 가 밀렸는데 같은 이름의 노드가 여럿이면 원래 자리에 가장 가까운 것을 고른다(첫 행이 아니라)', async () => {
    const { backend, engine } = setup();
    const row = (i: number, shift = 0): SemanticNode => ({ ref: `@e${i}`, role: 'button', name: '담기', rect: { x: 0, y: i * 300 + shift, width: 100, height: 100 } });
    const root = (children: SemanticNode[]): SemanticNode => ({ ref: '@e0', role: 'root', rect: { x: 0, y: 0, width: 1000, height: 2000 }, children });
    backend.setScreen(root([row(1), row(2), row(3)]));
    const third = (await engine.locate({ name: '담기' }))[2]!;
    // 위에 배너가 끼어 번호가 하나씩 밀리고 40 만큼 내려감: @e3 은 이제 배너 때문에 다른 노드(글자)
    backend.setScreen(root([{ ref: '@e1', role: 'text', text: '광고', rect: { x: 0, y: 0, width: 1000, height: 40 } }, { ...row(1, 40), ref: '@e2' }, { ref: '@e3', role: 'text', text: '사이', rect: { x: 0, y: 500, width: 10, height: 10 } }, { ...row(2, 40), ref: '@e4' }, { ...row(3, 40), ref: '@e5' }]));
    await engine.perform(third.ref, 'tap');
    expect(backend.calls.at(-1)).toBe('tap 50,990');
  });

  describe('act: 조작과 그 뒤의 화면을 한 번에(spec 0011)', () => {
    const at = (y: number, height: number) => ({ x: 0, y, width: 1000, height });
    const screen = (...children: SemanticNode[]): SemanticNode => ({ ref: '@e0', role: 'root', rect: at(0, 2000), children: [{ ref: '@h', role: 'button', name: '뒤로', rect: at(0, 100) }, ...children] });
    const list = screen({ ref: '@a', role: 'button', name: '담기', testId: 'add', rect: at(300, 100) }, { ref: '@off', role: 'button', name: '끔', rect: at(500, 100), states: { disabled: true } }, { ref: '@l', role: 'list', rect: at(100, 1900) }, { ref: '@z', role: 'button', name: '아래', rect: at(2500, 100) });
    const cart = screen({ ref: '@c', role: 'button', name: '결제하기', rect: at(300, 100) }, { ref: '@p', role: 'textbox', value: 'hunter2', states: { secure: true }, rect: at(500, 100) });
    type Params = Parameters<NonNullable<ScenarioBackend['act']>>[1];
    /** 기기가 replies 를 차례로 답한다(마지막 것은 되풀이) */
    async function acting(...replies: Array<ActResult | Error>) {
      const { backend, engine } = setup({ settleChangeMs: 1000, blankWaitMs: 300 });
      backend.setScreen(list);
      const got: Params[] = [];
      backend.act = async (_, p) => { got.push(p); const r = replies.length > 1 ? replies.shift()! : replies[0]!; if (r instanceof Error) throw r; return structuredClone(r); };
      await engine.observe();
      return { backend, engine, got };
    }
    const done: ActResult = { outcome: 'done', root: cart, app: 'com.shop', keyboardShown: true, changed: true, changedAfterMs: 120 };

    it('누를 것의 자리와 이름을 보내 기기가 누르기 직전에 다시 확인하게 하고, 받은 화면은 관찰한 것처럼 쓴다', async () => {
      const { backend, engine, got } = await acting(done);
      const reads = engine.screenReads!();
      const seen = await engine.act!({ action: 'tap', ref: '@a' });
      expect(got).toEqual([{ act: { kind: 'tap', expect: { role: 'button', name: '담기', testId: 'add', rect: at(300, 100) } }, changeMs: 1000, quietMs: 150, totalMs: expect.any(Number) }]);
      expect(seen).toMatchObject({ outcome: 'done', changed: true, changedAfterMs: 120, foreground: { app: 'com.shop', keyboardShown: true } });
      expect(JSON.stringify(seen)).not.toContain('hunter2'); // observe 와 같이 비밀번호를 가린다
      expect(engine.screenReads!() - reads).toBe(1);
      await engine.act!({ action: 'tap', ref: '@c' }, { loose: true }); // 받은 화면의 ref 로 이어서
      expect(got[1]).toMatchObject({ act: { expect: { name: '결제하기' } }, loose: true });
      expect(backend.calls).toEqual([]);
    });

    it('화면이 바뀌어 누르지 않았으면 moved 와 지금 화면', async () => {
      const { engine, got } = await acting({ outcome: 'moved', root: cart, changed: true });
      expect(await engine.act!({ action: 'tap', ref: '@a' })).toMatchObject({ outcome: 'moved', root: { children: [{}, { name: '결제하기' }, {}] } });
      expect(got).toHaveLength(1);
    });

    it('스크롤·뒤로·기다리기. 처음 보는 화면은 더 오래 보고 그림을 잡아 두고, 그림은 나중에 받는다', async () => {
      const { backend, engine, got } = await acting({ ...done, captureId: 7 });
      await engine.act!({ action: 'scroll', ref: '@l' });
      expect(got[0]!.act).toMatchObject({ kind: 'swipe', fromX: 500, toX: 500 });
      await engine.act!({ action: 'back' });
      expect(got[1]!.act).toEqual({ kind: 'back' });
      const seen = await engine.act!({ action: 'wait', changeMs: 500 }, { steady: true });
      expect(got[2]).toMatchObject({ act: { kind: 'wait' }, changeMs: 500, quietMs: 250, capture: true });
      backend.capture = async (_, id) => (id === 7 ? new Uint8Array([1, 2, 3]) : undefined);
      expect([...(await seen!.pixelsLater!())!]).toEqual([1, 2, 3]);
      backend.capture = async () => { throw new Error('끊김'); };
      expect(await seen!.pixelsLater!()).toBeUndefined(); // 그림을 못 받는 것은 조작의 실패가 아니다
    });

    it('모르는 기기면 undefined 이고 다시 묻지 않는다. 거부·화면 밖은 undefined(perform 이 다른 길로 한다), 꺼진 버튼은 perform 과 같은 오류', async () => {
      const { engine, got } = await acting(new RpcError(RPC_ERRORS.methodNotFound, '옛 헬퍼'));
      expect([await engine.act!({ action: 'tap', ref: '@a' }), await engine.act!({ action: 'back' })]).toEqual([undefined, undefined]);
      expect(got).toHaveLength(1);
      const refused = await acting({ outcome: 'refused', detail: '취소됨' });
      expect(await refused.engine.act!({ action: 'tap', ref: '@a' })).toBeUndefined();
      expect(await refused.engine.act!({ action: 'tap', ref: '@z' })).toBeUndefined();
      expect(await refused.engine.act!({ action: 'tap', ref: '@none' })).toBeUndefined();
      await expect(refused.engine.act!({ action: 'tap', ref: '@off' })).rejects.toMatchObject({ code: 'not-actionable' });
      expect(refused.got).toHaveLength(1);
    });

    it('답을 받지 못하면 다시 누르지 않고 화면만 다시 본다(두 번 누르지 않게)', async () => {
      const { backend, engine, got } = await acting(new Error('연결이 끊김'));
      backend.setScreen(cart);
      expect(await engine.act!({ action: 'tap', ref: '@a' })).toMatchObject({ outcome: 'done', changed: true });
      expect(got).toHaveLength(1);
      expect(backend.calls).toEqual([]);
    });

    it('덮은 창이 있으면 not-actionable, 다시 누르지 않는다', async () => {
      const { backend, engine } = await acting(new RpcError(RPC_ERRORS.invalidParams, '다른 앱의 창이 덮고 있음'));
      await expect(engine.act!({ action: 'tap', ref: '@a' })).rejects.toMatchObject({ code: 'not-actionable' });
      expect(backend.calls).toEqual([]);
    });

    it('조작 뒤 본문이 비어 있으면 내용이 뜰 때까지 기기에 더 기다리게 한다. 끝내 비면 상한까지만', async () => {
      const blank: ActResult = { ...done, root: screen({ ref: '@w', role: 'webview', rect: at(200, 1700) }) };
      const { engine, got } = await acting(blank, blank, done);
      expect(await engine.act!({ action: 'tap', ref: '@a' })).toMatchObject({ changed: true, changedAfterMs: 120, root: { children: [{}, { name: '결제하기' }, {}] } });
      expect(got.map((p) => p.act.kind)).toEqual(['tap', 'wait', 'wait']);
      const never = await acting(blank);
      const slow = never.backend.act!;
      never.backend.act = async (id, p) => { if (p.act.kind === 'wait') await new Promise((r) => setTimeout(r, 100)); return slow(id, p); };
      expect((await never.engine.act!({ action: 'tap', ref: '@a' }))!.outcome).toBe('done');
      expect(never.got.length).toBeLessThan(8);
    });
  });

  describe('시스템 알림창이 앱을 덮으면', () => {
    const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
    const covered: SemanticNode = { ref: '@e0', role: 'root', rect: box(0, 0, 1000, 2000), children: [
      { ref: '@e1', role: 'dialog', testId: 'system-alert', name: '소프트웨어 업데이트', rect: box(200, 800, 600, 400), children: [{ ref: '@e2', role: 'button', name: '지금 설치', rect: box(200, 1100, 300, 100) }, { ref: '@e3', role: 'button', name: '나중에', rect: box(500, 1100, 300, 100) }] },
      { ref: '@e4', role: 'button', name: '일반', rect: box(0, 900, 1000, 100) },
      { ref: '@e5', role: 'list', rect: box(0, 0, 1000, 2000) },
    ] };

    it('덮인 노드는 누르지도 밀지도 않고 알림창을 사유로 알린다(실기: 가려진 탭이 성공으로 끝나고 다음 스텝이 "노드가 없음" 으로 실패했다)', async () => {
      const { backend, engine } = setup();
      backend.setScreen(covered);
      await engine.observe();
      for (const [ref, action] of [['@e4', 'tap'], ['@e5', 'scroll'], ['@e4', 'press']] as const) {
        await expect(engine.perform(ref, action)).rejects.toMatchObject({ code: 'not-actionable', message: expect.stringMatching(/시스템 알림창이 가림: "소프트웨어 업데이트"\(버튼: 지금 설치, 나중에\)/) });
      }
      await expect(engine.session!.back()).rejects.toMatchObject({ code: 'not-actionable', message: expect.stringMatching(/시스템 알림창이 가림/) });
      expect(backend.calls).toEqual([]);
    });

    it('알림창의 버튼은 누를 수 있다', async () => {
      const { backend, engine } = setup();
      backend.setScreen(covered);
      const [later] = await engine.locate({ role: 'button', name: '나중에' });
      await engine.perform(later!.ref, 'tap');
      expect(backend.calls).toEqual(['tap 650,1150']);
    });
  });
});
