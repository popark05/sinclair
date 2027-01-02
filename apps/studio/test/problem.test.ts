// @vitest-environment node
// 오류 문구를 할 일로: 개발자용 원문('fetch failed')만 보여 주지 않는다. 모르는 오류는 원문 그대로, 아는 오류는 원문을 '자세히' 에 남긴다.
import { describe, expect, it } from 'vitest';
import { explain } from '../src/renderer/src/problem.tsx';

describe('explain', () => {
  it('서버에 닿지 않음 → 주소와 할 일, 설정에서 고칠 수 있다', () => {
    const e = explain(new Error("Error invoking remote method 'studio:request': Error: control-plane 에 닿지 않음(http://127.0.0.1:4780): fetch failed"));
    expect(e.why).toMatch(/^테스트 서버\(http:\/\/127\.0\.0\.1:4780\)가 응답하지 않아요/);
    expect(e).toMatchObject({ fix: 'settings', raw: 'control-plane 에 닿지 않음(http://127.0.0.1:4780): fetch failed' });
  });
  it.each([
    ['Claude API 자격 증명이 없음: ANTHROPIC_API_KEY(또는 …)를 설정', /키가 없어요/, 'settings'],
    ['Claude API 가 자격 증명을 거부함(401): ANTHROPIC_API_KEY 를 확인', /키가 맞지 않아요/, 'settings'],
    ['세션·테스트 실행이 도는 중 — 끝난 뒤 탐색', /다른 일이 실행되고 있어요/, undefined],
    ['데몬이 꺼져 있음(pid 12) — 다시 켜지면 저절로 붙는다', /^실행기가 꺼져 있어요.*저절로/, undefined],
    ['턴 한도 20 안에 목표를 이루지 못함', /^20단계 안에/, undefined],
    ['시간 한도 600000ms 에 닿음', /600초/, undefined],
    ['설정이 올바르지 않음: controlPlane: http(s) 주소여야 함', /http:\/\/ 나 https:\/\//, undefined],
    ['iOS 러너 사용 불가: xcodebuild 종료(코드 70): Xcode 가 iPhone 에 연결하지 못함(Device is busy: Connecting) — 케이블을 다시 꽂기 (28초 뒤에 다시 띄움, 케이블을 다시 꽂으면 바로)', /Xcode가 iPhone에 연결하지 못했어요.*28초 뒤에/, undefined],
    ['iOS 러너 사용 불가: xcodebuild 종료(코드 70): Xcode 가 iPhone 에 연결하지 못함(Device is busy)', /껐다 켜 주세요$/, undefined],
  ] as const)('%s', (raw, why, fix) => { const e = explain(raw); expect(e.why).toMatch(why); expect(e.fix).toBe(fix); });
  it('모르는 오류는 원문 그대로', () => { expect(explain(new Error('이상한 일'))).toEqual({ why: '이상한 일' }); });
});
