// @vitest-environment node
// 화면 트리(spec 0004): CDP 접근성 트리 + DOM 스냅샷 → SemanticNode. 역할 표·testId·placeholder·secure·disabled·checked·rect, 글자 접기.
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { Engine, SemanticNode } from '@sinclair/protocol';
import { createWebEngine, findBrowser } from '../src/index.ts';

// Chrome 기동·종료가 훅 안이다: 전체 스위트 부하에서는 기본 기한(훅 10초)을 넘었다(계약 스위트와 같은 이유)
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const url = pathToFileURL(path.resolve(import.meta.dirname, 'fixtures/login.html')).href;
const flat = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(flat)];

describe.skipIf(!findBrowser(process.env))('engine-web 화면 트리', () => {
  let engine: Engine;
  beforeAll(async () => { engine = await createWebEngine({ startUrl: url }); await engine.session!.open(url); }, 30_000);
  afterAll(async () => { await engine.dispose?.(); });

  it('역할·이름·testId·placeholder·상태·위치, 숨은 화면은 없다', async () => {
    const { root, location } = await engine.observe();
    expect(location).toBe(url);
    expect(root).toMatchObject({ role: 'root', name: 'Sinclair 로그인', rect: { x: 0, y: 0, width: 1280, height: 800 } }); // 루트는 뷰포트(모바일 루트 = 화면 크기와 같이 — Studio 의 화면 클릭 hit-test 가 루트부터 본다)
    const nodes = flat(root);
    const by = (q: Partial<SemanticNode>) => nodes.find((n) => Object.entries(q).every(([k, v]) => (n as unknown as Record<string, unknown>)[k] === v));
    expect(by({ role: 'heading', name: 'Sinclair 로그인' })).toBeTruthy();
    expect(by({ role: 'textbox', name: '아이디' })).toMatchObject({ testId: 'username', placeholder: '아이디', rect: expect.objectContaining({ width: expect.any(Number) }) });
    expect(by({ testId: 'password' })).toMatchObject({ role: 'textbox', states: { secure: true } });
    expect(by({ role: 'button', name: '회원가입' })?.states?.disabled).toBe(true);
    expect(by({ role: 'checkbox', name: '기억하기' })).toBeTruthy();
    expect(by({ role: 'combobox', name: '언어' })).toMatchObject({ testId: 'lang' });
    expect(by({ role: 'link', name: '도움말' })).toBeTruthy();
    expect(by({ role: 'text', text: '문의는 고객센터로' })).toBeTruthy(); // 이름 없는 문단의 글자
    expect(nodes.some((n) => n.name === '환영합니다')).toBe(false); // hidden 인 홈 화면
    // data-testid 가 있는 구조 노드(div·span)는 접지 않는다: 글자만 있으면 text 노드(글자 = 그 아래 전부), 컨트롤이 있으면 group
    expect(by({ testId: 'notice' })).toMatchObject({ role: 'text', text: '점검 02:00 예정' });
    expect(by({ testId: 'notice' })?.children).toBeUndefined();
    expect(by({ testId: 'seats' })).toMatchObject({ role: 'text', text: '3' }); // 인라인 span(접근성 트리에서 ignored 로 오는 경우)
    expect(by({ testId: 'gone' })).toBeUndefined(); // 보이지 않는(display:none) 노드는 testId 가 있어도 없다
    expect(by({ testId: 'links' })).toMatchObject({ role: 'group', children: [expect.objectContaining({ role: 'link', name: '공지' })] });
    expect(nodes.filter((n) => n.text === '로그인' && n.role === 'text')).toEqual([]); // 버튼 안 글자는 따로 text 노드가 되지 않는다
    // 보이는 글자는 그 노드의 text 로도 싣는다(Android TextView·Button 의 text 와 같은 뜻 — getByText 가 제목·버튼 글자를 찾는다)
    expect(by({ role: 'heading', name: 'Sinclair 로그인' })?.text).toBe('Sinclair 로그인');
    expect(by({ role: 'button', name: '로그인' })?.text).toBe('로그인');
    expect(by({ testId: 'password' })?.text).toBeUndefined();
    expect(new Set(nodes.map((n) => n.ref)).size).toBe(nodes.length);
  });

  it('비밀번호 칸의 값은 관찰에 나오지 않는다', async () => {
    const pw = (await engine.locate({ testId: 'password' }))[0]!;
    await engine.perform(pw.ref, 'type', 'hunter2');
    expect(JSON.stringify((await engine.observe()).root)).not.toContain('hunter2');
  });

  it('getByText 로 제목 글자를 찾는다(로그인 뒤 환영 화면)', async () => {
    await engine.session!.restart(url);
    const btn = (await engine.locate({ role: 'button', name: '로그인' }))[0]!;
    await engine.perform(btn.ref, 'tap');
    expect(await engine.locate({ text: '환영합니다' })).toHaveLength(1);
  });
});

describe('브라우저 해석', () => {
  it('SINCLAIR_WEB_BROWSER 가 없는 파일이면 그것을 쓰지 않고, 엔진 생성은 device-unavailable(안내)', async () => {
    await expect(createWebEngine({ startUrl: url, env: { SINCLAIR_WEB_BROWSER: '/no/such/chrome' } })).rejects.toMatchObject({ code: 'device-unavailable', message: expect.stringMatching(/SINCLAIR_WEB_BROWSER/) });
  });
});
