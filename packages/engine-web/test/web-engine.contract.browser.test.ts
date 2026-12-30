// @vitest-environment node
// engine-web 이 엔진 계약 스위트를 통과한다(spec 0004) — 실제 Chromium(설치된 Chrome 또는 Playwright Chromium)으로 로그인 웹 페이지.
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it, vi } from 'vitest';
import { engineContractSuite, type ContractScenario } from '@sinclair/protocol/testing';
import { createWebEngine, findBrowser } from '../src/index.ts';

// 계약 스위트는 테스트마다 새 엔진 = 새 Chrome 을 띄운다(한가할 때 1.4초). 전체 스위트가 병렬로 도는 동안은 기동만 5초를 넘어 기본 기한(5초·훅 10초)에 걸렸다
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const url = pathToFileURL(path.resolve(import.meta.dirname, 'fixtures/login.html')).href;
const scenario: ContractScenario = {
  navButton: { role: 'button', name: '로그인', exact: true },
  afterNav: { role: 'heading', name: '환영합니다' },
  textbox: { testId: 'username' },
  disabled: { role: 'button', name: '회원가입' },
  secure: { testId: 'password' },
  checkable: { testId: 'remember' },
  nonEditable: { role: 'heading', name: 'Sinclair 로그인' },
  appId: url,
};

if (findBrowser(process.env)) {
  engineContractSuite('engine-web(Chromium, 로그인 페이지)', { makeEngine: () => createWebEngine({ startUrl: url, settleChangeMs: 100, settleQuietMs: 100 }), scenario, navTimeoutMs: 3_000 }); // 계약 스위트는 안 바뀌는 화면에 모든 액션을 해 본다: 대기를 짧게(engine-mobile 과 같다)
  engineContractSuite('engine-web(휴대폰 흉내, 로그인 페이지)', { makeEngine: () => createWebEngine({ startUrl: url, mobile: true, settleChangeMs: 100, settleQuietMs: 100 }), scenario, navTimeoutMs: 3_000 });
} else {
  describe.skip('engine-web: 브라우저 없음(Chrome 이나 Playwright Chromium 을 설치하면 돈다)', () => { it('skip', () => {}); });
}
