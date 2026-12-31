// @vitest-environment jsdom
// 세션 패널(studio 05): 목표 → 실행(기기·에이전트 준비돼야), 턴 타임라인, 끝 결과, 중지, 판정 추가.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react';
import { SessionPanel } from '../src/renderer/src/SessionPanel.tsx';
import type { SessionEvent, SessionResult, StudioApi } from '../src/shared/studio-ipc.ts';

afterEach(cleanup);
// CodeBlock(문법 강조) 첫 렌더가 jsdom·병렬 실행에서 수 초 걸린다
vi.setConfig({ testTimeout: 20_000 });
function setup(over: Partial<StudioApi> = {}, deviceId = 'SER1', appId?: string, extra: { onBusyChange?: (b: boolean) => void; onTurn?: () => void } = {}) {
  let listener: ((e: { kind: 'session'; sessionId: string; payload: SessionEvent }) => void) | undefined;
  const calls: string[] = [];
  const api = {
    agentStatus: async () => ({ ready: true, model: 'claude-sonnet-5-5' }),
    startSession: async (d: string, goal: string, opts?: { restartApp?: string; secrets?: Record<string, string> }) => { calls.push(`start ${d} ${goal}${opts?.restartApp ? ` restart=${opts.restartApp}` : ''}${opts?.secrets ? ` secrets=${Object.keys(opts.secrets).join(',')}` : ''}`); return { sessionId: 's1' }; },
    stopSession: async (id: string) => { calls.push(`stop ${id}`); },
    assertNow: async (d: string, st: string) => { calls.push(`assert ${d} ${st}`); return { pass: false, reason: '설정 화면이 보인다' }; },
    onEvent: (cb: typeof listener) => { listener = cb; return () => { listener = undefined; }; },
    ...over,
  } as unknown as StudioApi;
  render(<SessionPanel api={api} deviceId={deviceId} {...(appId ? { appId } : {})} {...extra} />);
  const push = async (payload: SessionEvent) => { await act(async () => { listener?.({ kind: 'session', sessionId: 's1', payload }); }); };
  return { calls, push };
}


function setupWith(over: Partial<StudioApi>, props: Record<string, unknown> = {}) {
  const api = {
    agentStatus: async () => ({ ready: true, model: 'claude-sonnet-5-5' }),
    startSession: async () => ({ sessionId: 's1' }), stopSession: async () => {}, assertNow: async () => ({ pass: true, reason: '참' }),
    onEvent: () => () => {},
    ...over,
  } as unknown as StudioApi;
  const view = render(<SessionPanel api={api} deviceId="SER1" {...props} />);
  return { rerenderWith: (more: Record<string, unknown>) => view.rerender(<SessionPanel api={api} deviceId="SER1" {...props} {...more} />) };
}

const openOptions = async () => { fireEvent.click(await screen.findByRole('button', { name: /^옵션/ })); };

describe('SessionPanel', () => {
  it('목표를 넣고 실행 → 턴이 쌓이고 끝나면 결과', async () => {
    const { calls, push } = setup();
    fireEvent.change(await screen.findByRole('textbox', { name: '목표' }), { target: { value: '로그인해줘' } });
    await act(async () => { screen.getByRole('button', { name: '실행' }).click(); });
    expect(calls).toEqual(['start SER1 로그인해줘']);
    await push({ type: 'turn', index: 0, turn: { tool: 'tap', target: '@e4', role: 'button', label: '로그인', result: 'ok' } });
    await push({ type: 'turn', index: 1, turn: { tool: 'tap', target: '@e9', role: 'button', label: '확인', result: 'rejected', guard: 'gone', detail: '사라짐' } });
    await push({ type: 'done', result: { ok: true, summary: '환영합니다', turns: 2, modelCalls: 2 } });
    const turns = screen.getByRole('list', { name: '한 일' });
    expect(within(turns).getAllByRole('listitem').map((li) => li.textContent)).toEqual([expect.stringMatching(/1\. ‘로그인’ 버튼을 눌렀어요/), expect.stringMatching(/2\. ‘확인’ 버튼을 누르지 못했어요: 누르기 전에 화면에서 사라졌어요/)]);
    expect(screen.getByRole('status', { name: '세션 결과' }).textContent).toMatch(/성공했어요.*환영합니다.*2단계.*AI 호출 2회/);
  });

  it('앱 id 가 있으면 "앱 처음부터 시작" 이 기본으로 켜져 그 앱을 다시 띄우고 시작한다', async () => {
    const { calls } = setup({}, 'SER1', 'com.app');
    await openOptions();
    const box = await screen.findByRole('checkbox', { name: '앱 처음부터 시작' });
    expect((box as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: '목표' }), { target: { value: '로그인' } });
    await act(async () => { screen.getByRole('button', { name: '실행' }).click(); });
    expect(calls).toEqual(['start SER1 로그인 restart=com.app']);
  });

  it('앱 id 가 없으면 "앱 처음부터 시작" 은 꺼지고 비활성', async () => {
    setup();
    await openOptions();
    const box = await screen.findByRole('checkbox', { name: '앱 처음부터 시작' });
    expect((box as HTMLInputElement).checked).toBe(false);
    expect(box.getAttribute('aria-disabled')).toBe('true'); // astryx 는 비활성도 초점을 받게 aria-disabled 를 쓴다
  });

  it('실행 중임과 턴마다를 알린다(Workspace 가 화면 폴링을 멈추고 턴마다 한 번 받는다)', async () => {
    const busy: boolean[] = []; let turns = 0;
    const { push } = setup({}, 'SER1', undefined, { onBusyChange: (b: boolean) => busy.push(b), onTurn: () => { turns++; } });
    fireEvent.change(await screen.findByRole('textbox', { name: '목표' }), { target: { value: '로그인' } });
    await act(async () => { screen.getByRole('button', { name: '실행' }).click(); });
    await push({ type: 'turn', index: 0, turn: { tool: 'tap', target: '@e4', result: 'ok' } });
    await push({ type: 'turn', index: 1, turn: { tool: 'done', result: 'ok' } });
    await push({ type: 'done', result: { ok: true, turns: 2, modelCalls: 2 } });
    expect(busy).toEqual([false, true, false]); // 처음 상태도 알린다
    expect(turns).toBe(2);
  });

  it('요소 판정(studio 09): 고른 노드가 없으면 안내, 있으면 검사 종류·값으로 판정해 목록에 쌓고 기록에 kind expect', async () => {
    const recs: unknown[] = [];
    const calls: unknown[] = [];
    const expectCheck = async (d: string, query: unknown, matcher: string, expected?: string) => { calls.push([d, query, matcher, expected]); return { pass: true, reason: '통과' }; };
    const target = { query: { text: '창신동', exact: true }, code: "screen.getByText('창신동', { exact: true })", text: '창신동' };
    const { rerenderWith } = setupWith({ expectCheck }, { onRecord: (r: unknown) => recs.push(r) });
    expect(await screen.findByText(/기기 화면에서 요소를 누르면/)).toBeTruthy();
    rerenderWith({ target });
    const kind = await screen.findByRole('combobox', { name: '검사 종류' });
    expect(kind).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: '기대하는 값' })).toBeNull(); // 보인다 는 값이 없다
    await act(async () => { screen.getByRole('button', { name: '요소 확인' }).click(); });
    expect(calls).toEqual([['SER1', target.query, 'visible', undefined]]);
    const items = within(screen.getByRole('list', { name: '확인한 것' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(items[0]).toMatch(/맞아요 · expect\(screen.getByText\('창신동', \{ exact: true \}\)\).toBeVisible\(\)/);
    expect(recs.at(-1)).toMatchObject({ judgments: [{ kind: 'expect', query: target.query, matcher: 'visible', pass: true }] });
  });

  it('비밀값(agent-secrets 03): 넣으면 목표에 자리표시를 덧붙이고 목록에는 이름만, 실행에 값을 넘긴다; blocked 면 사유와 이름을 채워 둔다', async () => {
    const { calls, push } = setup();
    fireEvent.change(await screen.findByRole('textbox', { name: '목표' }), { target: { value: '차량 문을 연다' } });
    await openOptions();
    fireEvent.change(screen.getByRole('textbox', { name: '비밀값 이름' }), { target: { value: 'SIMPLE_PIN' } });
    fireEvent.change(screen.getByLabelText('비밀값 값'), { target: { value: '2580' } });
    await act(async () => { screen.getByRole('button', { name: '비밀값 추가' }).click(); });
    expect((screen.getByRole('textbox', { name: '목표' }) as HTMLTextAreaElement).value).toBe('차량 문을 연다\n비밀값 SIMPLE_PIN: {{secret:SIMPLE_PIN}}');
    const list = screen.getByRole('list', { name: '비밀값' });
    expect(list.textContent).toContain('SIMPLE_PIN');
    expect(document.body.textContent).not.toContain('2580');
    await act(async () => { screen.getByRole('button', { name: '실행' }).click(); });
    expect(calls).toEqual(['start SER1 차량 문을 연다\n비밀값 SIMPLE_PIN: {{secret:SIMPLE_PIN}} secrets=SIMPLE_PIN']);
    await push({ type: 'done', result: { ok: false, turns: 1, modelCalls: 1, reason: '막힘: 본인인증 화면', blocked: { reason: '본인인증 화면', secret: 'AUTH_CODE' } } });
    expect(screen.getByRole('status', { name: '세션 결과' }).textContent).toMatch(/막혀서 멈췄어요.*본인인증 화면.*AUTH_CODE/);
    expect((screen.getByRole('textbox', { name: '비밀값 이름' }) as HTMLInputElement).value).toBe('AUTH_CODE');
  });

  it('목표의 자리표시에 값이 없으면 실행하지 않고 알린다', async () => {
    const { calls } = setup();
    fireEvent.change(await screen.findByRole('textbox', { name: '목표' }), { target: { value: 'PIN {{secret:SIMPLE_PIN}} 로 연다' } });
    await act(async () => { screen.getByRole('button', { name: '실행' }).click(); });
    expect(calls).toEqual([]);
    expect(screen.getByText(/비밀값 SIMPLE_PIN 의 값을 넣어/)).toBeTruthy();
  });

  it('Run 이 이 기기를 쓰는 중이면(deviceInUse) 실행·판정을 막고 이유를 보인다', async () => {
    setupWith({}, { deviceInUse: true });
    fireEvent.change(await screen.findByRole('textbox', { name: '목표' }), { target: { value: '로그인' } });
    expect(screen.getByRole('button', { name: '실행' }).hasAttribute('disabled') || screen.getByRole('button', { name: '실행' }).getAttribute('aria-disabled') === 'true').toBe(true);
    expect(screen.getByText(/다른 테스트 실행이 이 기기를 쓰고 있어요/)).toBeTruthy();
  });

  it('열기 요청(studio-console 06): goalRequest 로 목표를 채우고 어디서 왔는지 보인다(실행은 하지 않음)', async () => {
    const { rerenderWith } = setupWith({});
    rerenderWith({ goalRequest: { goal: '로그인한다', label: 'Console · 로그인 @smoke', nonce: 1 } });
    expect(((await screen.findByRole('textbox', { name: '목표' })) as HTMLTextAreaElement).value).toBe('로그인한다');
    expect(screen.getByText(/웹 콘솔에서 열었어요 · Console · 로그인 @smoke/)).toBeTruthy();
  });

  it('지나간 화면을 이은 지도를 한 줄로 알리고, 누르면 세션이 간 순서만 본다. 잇지 못했으면 까닭을 말한다', async () => {
    const opened: string[] = [];
    const { push } = setup({}, 'SER1', undefined, { onShowPath: (m: { graph: string }) => opened.push(m.graph) } as never);
    const run = async (map: SessionResult['map']): Promise<string> => {
      fireEvent.change(await screen.findByRole('textbox', { name: '목표' }), { target: { value: '검색' } });
      await act(async () => { screen.getByRole('button', { name: '실행' }).click(); });
      await push({ type: 'done', result: { ok: true, turns: 1, modelCalls: 1, ...(map ? { map } : {}) } });
      return screen.getByRole('status', { name: '세션 결과' }).textContent!;
    };
    expect(await run({ graph: 'g1', isNew: false, passed: 4, path: [10, 14], screens: 2, moves: 3, problems: 1 })).toContain('지나간 화면 4개를 이 앱의 화면 흐름에 이었어요 · 새 화면 2개 · 오류 표시 1개');
    fireEvent.click(screen.getByRole('button', { name: '이 순서만 보기' }));
    expect(opened).toEqual(['g1']);
    expect(await run({ graph: 'g2', isNew: true, passed: 3, path: [0, 3], screens: 3, moves: 2, problems: 0 })).toContain('지나간 화면 3개로 이 앱의 화면 흐름을 만들었어요이 순서만 보기');
    expect(await run({ failed: '공간이 없음' })).toContain('지나간 화면을 화면 흐름에 잇지 못했어요 · 공간이 없음');
    expect(await run(undefined)).not.toContain('화면 흐름');
    expect(screen.queryByRole('button', { name: '이 순서만 보기' })).toBeNull();
  });

  it('도는 동안 지금 단계를, 끝나면 결과를 알리고(탭의 점·상태 줄), 코드는 눌러야 펼친다', async () => {
    const seen: unknown[] = [];
    const { push } = setup({}, 'SER1', undefined, { onActivity: (a: unknown) => seen.push(a) } as never);
    fireEvent.change(await screen.findByRole('textbox', { name: '목표' }), { target: { value: '검색' } });
    await act(async () => { screen.getByRole('button', { name: '실행' }).click(); });
    expect(seen.at(-1)).toEqual({ state: 'running', text: '화면을 살펴보고 있어요' });
    await push({ type: 'turn', index: 0, turn: { tool: 'tap', role: 'button', label: '검색', result: 'ok' } });
    expect(seen.at(-1)).toEqual({ state: 'running', text: '1단계: ‘검색’ 버튼을 눌렀어요' });
    expect(within(screen.getByRole('list', { name: '한 일' })).getByText('다음에 할 일을 정하고 있어요')).toBeTruthy();
    await push({ type: 'done', result: { ok: true, summary: '결과가 보인다', turns: 1, modelCalls: 1 } });
    expect(seen.at(-1)).toEqual({ state: 'ok', text: '성공했어요 · 결과가 보인다' });
    expect(screen.queryByRole('region', { name: '내보낼 코드' })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '다른 방법' })); });
    await act(async () => { fireEvent.click(await screen.findByRole('menuitem', { name: '코드 보기' })); });
    expect(await screen.findByRole('region', { name: '내보낼 코드' })).toBeTruthy();
  });

  it('옵션은 접혀 있고 지금 값을 줄에 보인다. 목표에 값 없는 비밀값이 있으면 실행하지 않고 펼친다', async () => {
    const { calls } = setup({}, 'SER1', 'com.app');
    const options = await screen.findByRole('button', { name: /^옵션 · 앱 처음부터 시작 · 비밀값 없음/ });
    expect(options.getAttribute('aria-expanded')).toBe('false');
    fireEvent.change(screen.getByRole('textbox', { name: '목표' }), { target: { value: '{{secret:PIN}} 을 넣는다' } });
    await act(async () => { screen.getByRole('button', { name: '실행' }).click(); });
    expect(calls).toEqual([]);
    expect(options.getAttribute('aria-expanded')).toBe('true');
  });

  it('앱 메뉴의 실행·중지는 보이는 탭에서만 받는다', async () => {
    let command!: (c: string) => void;
    const calls: string[] = [];
    const over = { onCommand: (cb: (c: string) => void) => { command = cb; return () => {}; }, startSession: async () => { calls.push('start'); return { sessionId: 's1' }; }, stopSession: async () => { calls.push('stop'); } } as never;
    const { rerenderWith } = setupWith(over, { active: false });
    fireEvent.change(await screen.findByRole('textbox', { name: '목표' }), { target: { value: '검색' } });
    await act(async () => { command('run'); });
    expect(calls).toEqual([]);
    rerenderWith({ active: true });
    await act(async () => { command('run'); });
    await act(async () => { command('stop'); });
    expect(calls).toEqual(['start', 'stop']);
  });

  it('실행 중에는 중지 버튼', async () => {
    const { calls, push } = setup();
    fireEvent.change(await screen.findByRole('textbox', { name: '목표' }), { target: { value: '오래' } });
    await act(async () => { screen.getByRole('button', { name: '실행' }).click(); });
    await act(async () => { screen.getByRole('button', { name: '중지' }).click(); });
    expect(calls).toEqual(['start SER1 오래', 'stop s1']);
    await push({ type: 'done', result: { ok: false, reason: '중지됨', turns: 1, modelCalls: 1 } });
    expect(screen.getByRole('status', { name: '세션 결과' }).textContent).toMatch(/중지했어요/); // 사람이 멈춘 것은 실패가 아니다
  });

  it('판정 추가: 지금 화면에 대한 참·거짓과 근거', async () => {
    const { calls } = setup();
    fireEvent.change(await screen.findByRole('textbox', { name: '확인할 문장' }), { target: { value: '홈 화면이다' } });
    await act(async () => { screen.getByRole('button', { name: '화면 확인' }).click(); });
    expect(calls).toEqual(['assert SER1 홈 화면이다']);
    expect(within(screen.getByRole('list', { name: '확인한 것' })).getByRole('listitem').textContent).toMatch(/달라요.*홈 화면이다.*설정 화면이 보인다/);
  });

  it('에이전트가 준비되지 않았거나 기기가 없으면 실행할 수 없고 이유를 보인다', async () => {
    setup({ agentStatus: async () => ({ ready: false, reason: 'ANTHROPIC_API_KEY 없음' }) } as Partial<StudioApi>);
    await screen.findByText(/AI 연결 키가 없어요/);
    expect(screen.getAllByRole('alert').map((a) => a.textContent).join('')).toMatch(/AI가 연결되지 않아 세션을 실행할 수 없어요.*AI 연결 키가 없어요/);
    expect(screen.getByRole('button', { name: '실행' }).getAttribute('aria-disabled')).toBe('true');
  });
});
