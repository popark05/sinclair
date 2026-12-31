// 탐색하다 만난 오류(spec 0008): 앱이 죽은 것은 기기의 기록·오류 창으로만, 오류 화면은 문구로. 어느 버튼에서 났는지와 함께 남는다.
import { describe, expect, it } from 'vitest';
import { OUTSIDE_APP, parseScreenGraph, type AppCrash, type DeviceLogsResult, type ScreenGraph, type SemanticNode, type SettledAction, type SettledScreen } from '@sinclair/protocol';
import { exploreApp, viewOf, type ExploreAppOptions } from '../src/index.ts';
import { errorNotice, hideTokens, looksEmpty, looksPlain, msBefore } from '../src/problems.ts';
import { button, ButtonApp, OUT, text, type Buttons } from '../src/testing/apps.ts';

const explore = (engine: ButtonApp, o: Partial<ExploreAppOptions> = {}) => exploreApp({ engine, platform: 'android', app: engine.appId, settleMs: 0, maxSteps: 100, ...o });
/** 사람이 읽는 꼴: 화면 --버튼--> 종류 사유 */
const told = (g: ScreenGraph): string[] => (g.problems ?? []).map((p) => {
  const s = g.screens.find((x) => x.id === p.from);
  return `${s?.title ?? '?'} --${s?.actions.find((a) => a.id === p.action)?.label ?? '?'}--> ${p.screen ? `${g.screens.find((x) => x.id === p.screen)!.title} ` : ''}${p.kind}/${p.by} ${p.summary}${p.count > 1 ? ` x${p.count}` : ''}`;
});
const later = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
const ok = (g: ScreenGraph): void => expect(parseScreenGraph(JSON.parse(JSON.stringify(g)))).toMatchObject({ ok: true });

const CRASH = '<crash>', RESTARTS = '<crash-restarts>', DIALOG = '<crash-dialog>', OTHERS = '<other-dialog>', ANR = '<anr>', EXIT = '<exit>', LATE = '<late>';
/** 누르면 죽는 버튼이 있는 앱과, 크래시 기록을 주는 기기 */
class Fragile extends ButtonApp {
  records: Array<{ time: number; crash: AppCrash }> = [];
  asked: number[] = [];
  dialog: SemanticNode[] | undefined;
  pressed: string[] = [];
  brokenLog: 'throws' | undefined;
  constructor(app: Buttons, readonly logs = true) { super(app, 'home', false); if (!logs) Object.assign(this, { diagnostics: undefined }); }
  crash(kind: AppCrash['kind'] = 'crash'): void { this.records.push({ time: Date.now(), crash: { kind, at: `t${this.records.length}`, summary: kind === 'anr' ? 'Input dispatching timed out' : `java.lang.IllegalStateException: ${this.records.length + 1}번째`, detail: 'at com.example.app.Main' } }); }
  diagnostics = async ({ sinceMs }: { sinceMs: number }): Promise<DeviceLogsResult> => {
    this.asked.push(sinceMs);
    if (this.brokenLog) throw new Error('기록을 읽지 못함');
    return { appId: this.appId, crashes: this.records.filter((r) => r.time >= Date.now() - sinceMs).map((r) => r.crash), text: '', truncated: false };
  };
  private home(): void { this.stack = []; this.outside = true; }
  private show(title: string, ...buttons: string[]): void { this.dialog = [text('dt', title, 200, { testId: 'android:id/alertTitle' }), ...buttons.map((b, i) => button(`d-${b}`, b, 260 + 60 * i, { testId: `android:id/aerr_${b}` }))]; }
  override go(to: string | null | undefined): void {
    if (to === CRASH) { this.crash(); this.home(); }
    else if (to === RESTARTS) { this.crash(); this.stack = this.stack.slice(0, 1); }
    else if (to === DIALOG) { this.crash(); this.home(); this.show('예시 앱이 계속 중단됨', 'close'); }
    else if (to === ANR) { this.crash('anr'); this.show('예시 앱이 응답하지 않음', 'close', 'wait'); }
    else if (to === OTHERS) this.show('다른 앱이 계속 중단됨', 'close');
    else if (to === EXIT) this.home();
    else super.go(to);
  }
  override tree(): SemanticNode { const t = super.tree(); return this.dialog ? { ...t, children: this.dialog } : t; }
  override tapped(n: SemanticNode): void {
    this.pressed.push(n.text!);
    if (!this.dialog) return super.tapped(n);
    const ours = !String(this.dialog[0]!.text).startsWith('다른');
    this.dialog = undefined;
    if (n.ref === 'd-close' && ours) this.home();
  }
}
const app = (to: string): Buttons => ({ home: ['Home', [['List', 'list'], ['Help', 'help']]], list: ['List', [['Alpha', null], ['Broken', to], ['Beta', null]]], help: ['Help', [['Contact', null]]] });

describe('앱이 죽음', () => {
  it('어느 화면의 어느 버튼에서 죽었는지와 기록을 남기고, 다시 띄워 나머지를 한다. 그 버튼은 다시 누르지 않는다', async () => {
    const engine = new Fragile(app(CRASH));
    const logs: Array<[string, string]> = [];
    const { graph, endedBy } = await explore(engine, { saveLog: async (to, t) => { logs.push([to, t]); } });
    expect(endedBy).toBe('done');
    expect(told(graph)).toEqual(['List --Broken--> crash/record java.lang.IllegalStateException: 1번째']);
    expect([graph.problems![0]!.log, logs]).toEqual(['logs/p1.txt', [['logs/p1.txt', 'at com.example.app.Main']]]);
    expect(engine.pressed.filter((p) => p === 'Broken')).toHaveLength(1);
    expect(engine.pressed).toEqual(expect.arrayContaining(['Alpha', 'Beta', 'Contact']));
    const at = graph.history.findIndex((e) => 'action' in e && e.action.includes('Broken'));
    expect(graph.history.slice(at, at + 2)).toMatchObject([{ arrived: OUTSIDE_APP }, { launch: true, reset: false }]); // 뒤로 눌러 돌아오려 하지 않는다
    ok(graph);
  });

  it('죽은 앱이 곧바로 앞 화면으로 다시 떠도 알아본다', async () => {
    const { graph } = await explore(new Fragile(app(RESTARTS)));
    expect(told(graph)).toEqual(['List --Broken--> crash/record java.lang.IllegalStateException: 1번째']);
    expect(graph.moves.filter((m) => m.action.includes('Broken'))).toMatchObject([{ to: OUTSIDE_APP }]);
  });

  it('다른 앱이나 사이트로 나간 것, 앱을 끝내는 버튼은 죽은 것이 아니다', async () => {
    for (const to of [OUT, EXIT]) {
      const engine = new Fragile(app(to));
      const { graph } = await explore(engine);
      expect(graph.problems).toBeUndefined();
      expect(graph.moves.some((m) => m.action.includes('Broken') && m.to === OUTSIDE_APP)).toBe(true);
    }
  });

  it('조작 전에 있던 크래시 기록은 그 버튼의 것이 아니다', async () => {
    const engine = new Fragile(app(OUT));
    engine.records.push({ time: Date.now() - 60_000, crash: { kind: 'crash', at: '어제', summary: '옛 크래시', detail: '' } });
    expect((await explore(engine)).graph.problems).toBeUndefined();
    expect(Math.max(...engine.asked)).toBeLessThan(30_000);
  });

  it('기기의 오류 창: 우리 앱의 것이면 닫고 남긴다. 다른 앱의 것이면 치우기만 한다', async () => {
    const ours = new Fragile(app(DIALOG));
    expect(told((await explore(ours)).graph)).toEqual(['List --Broken--> crash/record java.lang.IllegalStateException: 1번째']);
    const stuck = new Fragile(app(ANR));
    expect(told((await explore(stuck)).graph)).toEqual(['List --Broken--> anr/record Input dispatching timed out']);
    expect(stuck.pressed).toContain('close');
    const others = await explore(new Fragile(app(OTHERS)));
    expect(others.graph.problems).toBeUndefined();
    expect(others.graph.screens.map((s) => s.title).sort()).toEqual(['Help', 'Home', 'List']); // 창을 화면으로 적지 않는다
  });

  it('기록을 읽을 수 없으면 오류 창만으로 알아보고, 창도 없으면 앱 밖으로 나간 것으로 적는다', async () => {
    for (const broken of [true, false]) {
      const make = (to: string): Fragile => { const e = new Fragile(app(to), broken); if (broken) e.brokenLog = 'throws'; return e; };
      expect(told((await explore(make(DIALOG))).graph)).toEqual(['List --Broken--> crash/dialog 예시 앱이 계속 중단됨']);
      const { graph, endedBy } = await explore(make(CRASH));
      expect([endedBy, graph.problems]).toEqual(['done', undefined]);
    }
  });

  it('누른 뒤 늦게 죽으면, 다음에 누르기 전에 알아보고 앞에서 누른 버튼의 것으로 적는다', async () => {
    class Late extends Fragile {
      waiting = false;
      override go(to: string | null | undefined): void { if (to === LATE) this.waiting = true; else super.go(to); }
      async act(what: SettledAction): Promise<SettledScreen> {
        const before = JSON.stringify(this.tree());
        let outcome: SettledScreen['outcome'] = 'done';
        if (this.waiting && what.action !== 'wait') { this.waiting = false; outcome = 'moved'; super.go(CRASH); this.setRoot(this.tree()); }
        else if (what.action === 'tap') await this.perform(what.ref, 'tap'); else if (what.action === 'back') await this.session.back();
        return { ...(await this.observe({ foreground: true })), outcome, changed: JSON.stringify(this.tree()) !== before };
      }
    }
    const engine = new Late(app(LATE));
    const { graph } = await explore(engine);
    expect(told(graph)).toEqual(['List --Broken--> crash/record java.lang.IllegalStateException: 1번째']);
    expect(engine.pressed).toEqual(expect.arrayContaining(['Alpha', 'Beta', 'Contact']));
    ok(graph);
  });

  it('앱 밖으로 나가지 않아 놓친 크래시는 끝에서 찾아 버튼 없이 남긴다', async () => {
    class Hidden extends Fragile { override go(to: string | null | undefined): void { if (to === CRASH) { this.crash(); this.stack = ['splash']; this.slow = true; } else super.go(to); }
      slow = false;
      override async observe(o?: Parameters<Fragile['observe']>[0]) { if (this.slow) { this.slow = false; await later(300); } return super.observe(o); } } // 조작 하나는 실제로 1초쯤 걸린다
    const { graph } = await explore(new Hidden({ ...app(CRASH), splash: ['Welcome back', [['Start', 'home']]] }));
    expect(told(graph)).toEqual(['? --?--> crash/record java.lang.IllegalStateException: 1번째']);
    ok(graph);
  });

  it('띄우자마자 죽으면 그렇게 말하고 멈춘다', async () => {
    class Dead extends Fragile { override launch(reset: boolean): void { super.launch(reset); this.crash(); this.outside = true; this.setRoot(this.tree()); } }
    await expect(explore(new Dead(app(OUT)))).rejects.toThrow('앱을 띄우자마자 죽음: java.lang.IllegalStateException: 1번째');
  });

  it('이어서 해도 앞의 오류가 남고, 같은 버튼을 다시 눌러 죽이지 않는다', async () => {
    const engine = new Fragile(app(CRASH));
    const first = await explore(engine, { maxSteps: 6 });
    expect(told(first.graph)).toHaveLength(1);
    await later(300);
    const { graph } = await explore(engine, { resume: JSON.parse(JSON.stringify(first.graph)) as ScreenGraph });
    expect(told(graph)).toEqual(told(first.graph));
    expect(engine.pressed.filter((p) => p === 'Broken')).toHaveLength(1);
  });
});

describe('오류 화면', () => {
  it('누른 버튼과 함께 남기고, 화면은 지도에도 남는다', async () => {
    const { graph } = await explore(new ButtonApp({ home: ['Home', [['Orders', 'broken'], ['Help', 'help']]], broken: ['주문을 불러오지 못했습니다', [['다시 시도', null]]], help: ['Help', []] }, 'home', false));
    expect(told(graph)).toEqual(['Home --Orders--> 주문을 불러오지 못했습니다 error-screen/words 주문을 불러오지 못했습니다']);
    expect(graph.screens.map((s) => s.title)).toContain('주문을 불러오지 못했습니다');
    ok(graph);
  });

  it('보던 화면 위에 뜬 안내도 남긴다. 그대로 떠 있는 동안 다른 버튼의 것으로 또 적지 않는다', async () => {
    class Banner extends ButtonApp {
      shown = false;
      override nodes(s: string): SemanticNode[] { return [...super.nodes(s), ...['The first story', 'The second story', 'The third story', 'The fourth story', 'The fifth story', 'The sixth story'].map((t, i) => text(`p${i}`, t, 400 + i * 20)), ...(this.shown && s === 'home' ? [text('snack', 'Something went wrong', 600)] : [])]; }
      override tapped(n: SemanticNode): void { if (n.text === 'Save') this.shown = true; super.tapped(n); }
    }
    const { graph } = await explore(new Banner({ home: ['Home', [['Save', null], ['Share', null], ['Copy', null]]] }, 'home', false));
    expect(told(graph)).toEqual(['Home --Save--> Home error-screen/words Something went wrong']);
  });

  it('앱을 켰을 때부터 오류면 버튼 없이 남긴다', async () => {
    const { graph } = await explore(new ButtonApp({ home: ['네트워크 연결을 확인해 주세요', [['다시 시도', null]]] }), { maxSteps: 3 });
    expect(graph.problems).toBeUndefined(); // '확인해 주세요' 만으로는 오류라고 하지 않는다
    const down = await explore(new ButtonApp({ home: ['서버에 연결할 수 없습니다', [['다시 시도', null]]] }), { maxSteps: 1 });
    expect(told(down.graph)).toEqual(['? --?--> 서버에 연결할 수 없습니다 error-screen/words 서버에 연결할 수 없습니다']);
  });

  const page = (words: string[], buttons: string[] = []) => viewOf({ ref: '@', role: 'root', rect: { x: 0, y: 0, width: 360, height: 1500 }, children: [...words.map((w, i) => text(`w${i}`, w, 40 + 40 * i)), ...buttons.map((b, i) => button(`b${i}`, b, 900 + 60 * i))] }, 'android');
  it.each(['오류가 발생했습니다', '문제가 생겼어요', '일시적인 오류입니다', '알 수 없는 오류', '정보를 불러올 수 없습니다', '요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요', '페이지를 찾을 수 없습니다', '오류', '오류 코드: 1042',
    'Something went wrong', 'An unexpected error occurred', "Couldn't load the feed", 'Unable to connect', 'Page not found', 'Please try again later', '502 Bad Gateway', 'No internet connection'])('오류로 본다: %s', (words) => { expect(errorNotice(page([words]))).toBe(words); });
  it.each(['검색 결과가 없습니다', '검색 결과를 찾을 수 없습니다', '오류가 발생하면 고객센터로 알려 주세요', '문제 해결', '오류 신고', '이메일 형식이 올바르지 않습니다', '저장했습니다', 'If something went wrong, contact us', 'Error reporting', 'No results found', 'You can load more', '인터넷 연결 설정', '서버 오류 신고하기'])('오류가 아니다: %s', (words) => { expect(errorNotice(page([words]))).toBeUndefined(); });

  it('글이 많은 화면 속의 같은 말, 버튼에 적힌 말, 누른 제목의 글을 연 화면은 오류가 아니다', () => {
    const many = ['도움말', '로그인 안내', '결제 안내', '배송 안내', '환불 안내', '문의 안내', '오류가 발생했습니다'];
    expect(errorNotice(page(many))).toBeUndefined();
    expect(errorNotice(page(many, ['다시 시도']))).toBe('오류가 발생했습니다');
    expect(errorNotice(page(many), { before: page(many.slice(0, 6)), here: true })).toBe('오류가 발생했습니다');
    expect(errorNotice(page(['도움말'], ['오류가 발생했습니다']))).toBeUndefined();
    expect(errorNotice(page(['결제 중 오류가 발생했어요']), { pressed: '3. 결제 중 오류가 발생했어요' })).toBeUndefined();
    expect(errorNotice(page([`오류가 발생했습니다. ${'긴 기사의 본문입니다. '.repeat(12)}`]))).toBeUndefined();
  });
});

/** 조작마다 앱 로그를 적는 앱. 시각은 이 컴퓨터의 것(Android 의 로그와 같은 형식) */
class Logging extends ButtonApp {
  lines: Array<{ time: number; text: string; error?: string }> = [];
  reads = 0;
  write(text: string, error?: string): void { this.lines.push({ time: Date.now(), text, ...(error ? { error } : {}) }); }
  diagnostics = async ({ sinceMs }: { sinceMs: number }): Promise<DeviceLogsResult> => {
    this.reads++;
    const now = Date.now(), seen = this.lines.filter((l) => l.time >= now - sinceMs), stamp = (t: number): string => new Date(t).toISOString().slice(5, 23).replace('T', ' ');
    const errors = seen.flatMap((l) => (l.error ? [{ at: stamp(l.time), summary: l.error }] : []));
    return { appId: this.appId, crashes: [], text: seen.map((l) => `${stamp(l.time)} ${l.text}`).join('\n'), truncated: false, now: stamp(now), ...(errors.length ? { errors } : {}) };
  };
  override async perform(...a: Parameters<ButtonApp['perform']>): Promise<void> { await later(120); this.write(`press ${a[0]}`); await super.perform(...a); }
}
const list = (names: string[]): Buttons => ({ home: ['Home', names.map((n): [string, string | null] => [n, null])] });

describe('그 순간의 로그', () => {
  it('화면은 그대로인데 로그에만 남은 오류를, 시각으로 그 버튼에 붙인다. 기록은 그 조작 동안의 것이고 가려서 남긴다', async () => {
    class Shop extends Logging { override tapped(n: SemanticNode): void { if (n.text === 'Broken') { this.write('GET /orders?token=abc123 kim@example.com', 'HTTP 500 https://api.example.com/orders?token=abc123'); } super.tapped(n); } }
    const engine = new Shop(list(['Alpha', 'Broken', 'Beta', 'Gamma', 'Delta', 'Share', 'Copy', 'Print', 'Zoom', 'Rotate', 'Flip', 'Crop']), 'home', false);
    const logs = new Map<string, string>();
    const { graph } = await explore(engine, { mask: (t) => t.replaceAll('kim@example.com', '<이메일>'), saveLog: async (to, t) => { logs.set(to, t); } });
    expect(told(graph)).toEqual(['Home --Broken--> Home log-error/log HTTP 500 https://api.example.com/orders?token=<가림>']);
    expect(logs.get(graph.problems![0]!.log!)).toMatch(/press b1\n\S+ \S+ GET \/orders\?token=<가림> <이메일>/);
    expect(logs.get(graph.problems![0]!.log!)).not.toMatch(/press b[4-9]/);
    expect(engine.reads).toBeLessThan(graph.steps / 2); // 조작마다 묻지 않는다
    ok(graph);
  }, 20_000);

  it('되풀이되는 같은 오류는 처음 난 곳 하나로 센다. 앱을 켤 때 난 것이면 버튼이 없다', async () => {
    class Polling extends Logging { override launch(r: boolean): void { super.launch(r); this.write('poll', 'HTTP 503 https://api.example.com/ping/1'); } override tapped(n: SemanticNode): void { this.write('poll', `HTTP 503 https://api.example.com/ping/${this.lines.length}`); super.tapped(n); } }
    const { graph } = await explore(new Polling(list(['Alpha', 'Beta']), 'home', false), { maxSteps: 3 });
    expect(graph.problems).toHaveLength(1);
    expect(graph.problems![0]).toMatchObject({ kind: 'log-error', screen: 's1', count: expect.any(Number) });
    expect(graph.problems![0]!.count).toBeGreaterThan(1);
    expect(graph.problems![0]!.from).toBeUndefined();
  }, 20_000);

  it('화면에도 보인 오류면 그 하나에 로그를 붙이고 따로 적지 않는다', async () => {
    class Down extends Logging { override go(to: string | null | undefined): void { if (to === 'broken') this.write('boom', 'java.io.IOException: down'); super.go(to); } }
    const logs = new Map<string, string>();
    const { graph } = await explore(new Down({ home: ['Home', [['Orders', 'broken'], ['Help', 'help']]], broken: ['주문을 불러오지 못했습니다', [['다시 시도', null]]], help: ['Help', [['Contact', null]]] }, 'home', false), { saveLog: async (to, t) => { logs.set(to, t); } });
    expect(told(graph)[0]).toBe('Home --Orders--> 주문을 불러오지 못했습니다 error-screen/words 주문을 불러오지 못했습니다');
    expect(graph.problems!.filter((p) => p.action === graph.problems![0]!.action)).toHaveLength(1);
    expect(logs.get('logs/p1.txt')).toMatch(/boom/);
  }, 20_000);

  it('보이는 것이 거의 없는 화면은 빈 화면으로 짐작한다. 그림이 차 있으면(게임, 지도) 아니다', async () => {
    const png = (bytes: number): Uint8Array => { const b = Buffer.alloc(bytes); b.set([0x89, 0x50, 0x4e, 0x47]); b.writeUInt32BE(360, 16); b.writeUInt32BE(720, 20); return b; };
    const app: Buttons = { home: ['Home', [['Orders', 'blank'], ['Help', 'help']]], blank: ['Orders', []], help: ['Help', [['Contact', null]]] };
    const run = async (bytes: number) => told((await explore(new (class extends ButtonApp { override async observe(o?: Parameters<ButtonApp['observe']>[0]) { return { ...(await super.observe(o)), ...(o?.pixels ? { pixels: png(bytes) } : {}) }; } })(app, 'home', false), { saveScreenshot: async () => {} })).graph);
    expect(await run(2_000)).toEqual(['Home --Orders--> Orders blank/empty 보이는 것이 거의 없는 화면']);
    expect(await run(200_000)).toEqual([]);
    expect([looksPlain(png(2_000)), looksPlain(png(200_000)), looksPlain(new Uint8Array(100))]).toEqual([true, false, undefined]);
    const page = (...children: SemanticNode[]) => viewOf({ ref: '@', role: 'root', rect: { x: 0, y: 0, width: 360, height: 720 }, children }, 'android');
    expect([looksEmpty(page()), looksEmpty(page(button('b', '뒤로', 0), text('t', '주문', 60))), looksEmpty(page(text('t', '주문', 60), button('b', '담기', 120))), looksEmpty(page(text('t', '주문', 60), text('u', '없음', 120))), looksEmpty(page(text('t', '불러오는 중', 60))), looksEmpty(page(text('t', '내역이 없습니다', 360)))]).toEqual([true, true, false, false, false, false]);
  });

  it('로그에서 토큰·쿠키·질의 값·위치·차대번호를 지우고, 스택과 보통 글은 그대로 둔다', () => {
    const hidden = hideTokens(['Authorization: Bearer abcdef123456', 'Set-Cookie: sid=1a2b3c; Path=/', '{"access_token":"a1b2c3","password" : "hunter2","name":"cart"}', 'GET https://x.example.com/a?user=kim&page=2', 'latitude=37.123456, lng: 127.5', 'vin KMHXX00XXXX000001', 'id 0123456789abcdef0123456789abcdef'].join('\n'));
    for (const secret of ['abcdef123456', '1a2b3c', 'a1b2c3', 'hunter2', 'kim', '37.123456', '127.5', 'KMHXX00XXXX000001', '0123456789abcdef']) expect(hidden).not.toContain(secret);
    expect(hidden).toContain('"name":"cart"');
    const plain = 'java.lang.IllegalStateException: 빈 주문\n\tat com.example.shop.feature.orders.OrdersViewModel$load$1.invokeSuspend(OrdersViewModel.kt:42)\nHTTP 500 https://api.example.com/v1/orders';
    expect(hideTokens(plain)).toBe(plain);
  });

  it('두 시각의 사이: 새해를 넘겨도', () => {
    expect([msBefore('12-31 23:59:59.500', '01-01 00:00:00.250'), msBefore('03-02 10:00:00.000', '03-02 10:00:01.000 I x'), msBefore('Dec 1', '03-02 10:00:01.000')]).toEqual([750, 1000, undefined]);
  });
});
