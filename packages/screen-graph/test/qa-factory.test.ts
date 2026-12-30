import { describe, expect, it } from 'vitest';
import type { GraphScreen } from '@sinclair/protocol';
import { fromQaFactoryGraph, readScreenGraph } from '../src/index.ts';
import { shopGraphText } from './shop.ts';

const e = (o: object) => ({ key: 'k', cls: 'android.view.View', resource_id: '', text: '', desc: '', bounds: [0, 0, 10, 10], clickable: false, scrollable: false, editable: false, enabled: true, selected: false, ...o });
const node = (o: object = {}) => ({ id: 's1', fingerprint: 'f', title: '제목', activity: '', screenshot: '', size: [100, 200], depth: 0, visits: 1, elements: [], actions: [], tried: [], aliases: [], titles: ['제목'], selections: [], loading: false, first_seen: 1, ...o });
const old = (platform: string, nodes: object[], o: object = {}) => ({ schema: 1, app: { name: '예시', platform, android: { package: 'com.example.a' }, ios: { bundle_id: 'com.example.b' }, web: { url: 'https://example.com/' } }, root: 's1', steps: 0, history: [], nodes, edges: [], ...o });
const read = (g: object) => { const r = fromQaFactoryGraph(g); if (!r.ok) throw new Error(r.errors.join('\n')); return r.value; };
const screen = (platform: string, elements: object[], o: object = {}): GraphScreen => read(old(platform, [node({ elements, ...o })])).screens[0]!;

describe('QA Factory 옛 그래프 읽기', () => {
  it('탐색기가 남긴 진짜 기록: 앱 밖은 화면이 아니라 도착지로, 이동·기록은 모두 이어진다', () => {
    const r = readScreenGraph(shopGraphText());
    if (!r.ok) throw new Error(r.errors.join('\n'));
    expect(r.value.app).toEqual({ platform: 'android', name: '예시 상점', id: 'com.example.shop' });
    expect(r.value.screens).toHaveLength(10);
    expect(r.value.moves.some((m) => m.to === 'outside')).toBe(true);
    expect(r.value.history[0]).toEqual({ launch: true, reset: true, arrived: 's1' });
    // 옮긴 것을 다시 읽어도 같다
    expect(readScreenGraph(JSON.stringify(r.value))).toEqual(r);
  });

  it('Android: 역할은 헬퍼와 같이, content-desc 는 이름, 글자는 글자. 안쪽 글자를 빌린 버튼은 그 글자로 찾는다', () => {
    const s = screen('android', [
      e({ key: 'row', clickable: true, text: '설정', bounds: [0, 0, 100, 50] }), e({ key: 'label', cls: 'android.widget.TextView', text: '설정', bounds: [10, 10, 60, 40] }),
      e({ key: 'icon', cls: 'android.widget.ImageButton', desc: '검색', clickable: true }),
      e({ key: 'sw', cls: 'android.widget.Switch', text: '알림', clickable: true, selected: true, enabled: false }),
    ]);
    expect(s.elements.map(({ role, name, text, states, find }) => ({ role, name, text, states, find }))).toEqual([
      { role: 'button', name: undefined, text: undefined, states: undefined, find: { text: '설정', exact: true } },
      { role: 'text', name: undefined, text: '설정', states: undefined, find: { text: '설정', exact: true } },
      { role: 'button', name: '검색', text: undefined, states: undefined, find: { role: 'button', name: '검색', exact: true } },
      { role: 'switch', name: undefined, text: '알림', states: { checked: true, disabled: true }, find: { text: '알림', exact: true } },
    ]);
  });

  it('입력 칸에 담긴 글자는 옮기지 않는다(개인정보일 수 있다)', () => {
    const s = screen('android', [e({ key: 'id|EditText|', cls: 'android.widget.EditText', resource_id: 'com.example.a:id/email', text: '적은 글자', editable: true, clickable: true })]);
    expect(JSON.stringify(s)).not.toContain('적은 글자');
    expect(s.elements[0]).toMatchObject({ role: 'textbox', does: ['tap', 'type'], find: { testId: 'com.example.a:id/email' } });
  });

  it('항목 번호가 든 id 는 글자가 있으면 글자로 찾고, 같은 것이 여럿이면 몇 번째인지로', () => {
    const s = screen('android', [
      e({ key: 'a', cls: 'android.widget.Button', resource_id: 'card:1', text: '열기', clickable: true }), e({ key: 'b', cls: 'android.widget.Button', text: '더보기', clickable: true }), e({ key: 'c', cls: 'android.widget.Button', text: '더보기', clickable: true }),
    ]);
    expect(s.elements.map((x) => x.find)).toEqual([{ text: '열기', exact: true }, { text: '더보기', exact: true, nth: 0 }, { text: '더보기', exact: true, nth: 1 }]);
  });

  it('iOS: StaticText 는 글자, 나머지는 이름. 접힌 큰 제목은 막대의 식별자, 비밀번호 칸은 secure', () => {
    const s = screen('ios', [
      e({ key: '|NavigationBar|설정', cls: 'StaticText', text: '설정' }), e({ key: 't', cls: 'StaticText', text: '안내' }), e({ key: 'b', cls: 'Button', text: '저장', clickable: true }),
      e({ key: 'p', cls: 'SecureTextField', text: '비밀번호', editable: true }),
    ]);
    expect(s.elements.map(({ role, name, text, testId }) => ({ role, name, text, testId }))).toEqual([
      { role: 'group', testId: '설정' }, { role: 'text', text: '안내' }, { role: 'button', name: '저장' }, { role: 'textbox', name: '비밀번호' },
    ].map((x) => ({ name: undefined, text: undefined, testId: undefined, ...x })));
    expect(s.elements[3]!.states).toEqual({ secure: true });
  });

  it('웹: 이름이 있는 요소의 DOM id 는 testId 로 믿지 않는다', () => {
    const s = screen('web', [e({ key: 'a', cls: 'a', text: '가격', resource_id: 'nav-price', clickable: true }), e({ key: 'h', cls: 'heading', text: '요금제' }), e({ key: 'i', cls: 'input:email', resource_id: 'login-email', editable: true })]);
    expect(s.elements.map((x) => x.find)).toEqual([{ role: 'link', name: '가격', exact: true }, { role: 'heading', name: '요금제', exact: true }, { testId: 'login-email' }]);
  });

  it('그림에서 읽은 글자는 남기되 테스트로 찾지 않는다', () => {
    const s = screen('android', [e({ key: 'm', cls: 'mirage.text', text: '새 게임', clickable: true })], { actions: [{ type: 'tap', target: 'm', label: '새 게임', text: '' }] });
    expect(s.elements[0]).toMatchObject({ text: '새 게임' });
    expect(s.elements[0]!.find).toBeUndefined();
    expect(s.actions[0]!.find).toBeUndefined();
  });

  it('처음 본 화면에 없던 대상(스크롤 뒤)은 key 로 찾는다. 몇 개였는지 모르는 것은 찾지 않는다', () => {
    const edge = (target: string) => ({ source: 's1', target: 's1', action: { type: 'tap', target, label: 'x', text: '' }, count: 1 });
    const g = read(old('android', [node()], { edges: [edge('com.example.a:id/more|Button|더 보기'), edge('|View|아래 항목'), edge('|View|아래 항목#2'), edge('com.example.a:id/card:7|View|')] }));
    expect(g.screens[0]!.actions.map((a) => a.find)).toEqual([{ testId: 'com.example.a:id/more' }, { text: '아래 항목', exact: true }, undefined, { testId: 'com.example.a:id/card:7' }]);
  });

  it('그래프가 아닌 것과 깨진 것은 이유와 함께 거부한다', () => {
    expect(readScreenGraph('{')).toMatchObject({ ok: false });
    expect(readScreenGraph('{"schema":2}')).toMatchObject({ ok: false });
    expect(fromQaFactoryGraph(old('android', [node()], { root: 's9' }))).toEqual({ ok: false, errors: ['root: 없는 화면: s9'] });
  });
});
