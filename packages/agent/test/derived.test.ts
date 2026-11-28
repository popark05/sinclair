// 녹화 캐시(recording-cache 08): 이번 실행의 값은 재생하지 않는다. 입력한 글자가 목표에 적힌 값인지, 화면에서 읽은 값인지를 가른다.
import { describe, it, expect } from 'vitest';
import type { SemanticNode } from '@sinclair/protocol';
import { derivedReason, derivedJoinReason, shownTexts } from '../src/derived.ts';

const shown = (...t: string[]) => t;

describe('derivedReason — 목표에 적힌 값과 모델이 지은 값은 재생한다', () => {
  it('목표에 적힌 글자(대소문자·공백 무시)는 재생한다', () => {
    expect(derivedReason('Nimbus Paper Co', '회사 이름 nimbus  paper co 로 등록', { shown: shown('회사 이름') })).toBeUndefined();
  });

  it('모델이 스스로 지은 값(목표에도 화면에도 없다)은 재생한다', () => {
    expect(derivedReason('테스트 메모', '메모를 하나 남긴다', { shown: shown('메모', '저장') })).toBeUndefined();
  });

  it('목표에 적힌 값이면 화면에도 보여도 재생한다 — 목표가 값의 출처다', () => {
    expect(derivedReason('TK-4972', '참조번호 TK-4972 로 검색', { shown: shown('TK-4972') })).toBeUndefined();
  });

  it('빈 값은 판정하지 않는다', () => {
    expect(derivedReason('  ', '목표', { shown: shown('  ') })).toBeUndefined();
  });
});

describe('derivedReason — 화면에서 읽은 값', () => {
  it('whole-node: 어떤 노드가 말한 글자 전체와 같다(공백·대소문자 무시)', () => {
    expect(derivedReason('Jane Doe', '프로필 이름을 검색창에 옮겨 적는다', { shown: shown('이름', 'jane  doe') })).toBe('whole-node');
  });

  it('minted-token: 숫자가 든 한 덩어리가 어떤 노드에 한 단어로 보였다(인증 코드·참조번호)', () => {
    expect(derivedReason('482913', '화면에 뜬 인증 코드를 입력', { shown: shown('인증 코드: 482913 (3분간 유효)') })).toBe('minted-token');
    expect(derivedReason('TK-4972', '방금 만든 티켓을 검색', { shown: shown('접수 번호 TK-4972') })).toBe('minted-token');
  });

  it('whole-node 가 minted-token 보다 먼저다(노드가 값만 말하면 그것)', () => {
    expect(derivedReason('482913', '코드 입력', { shown: shown('코드 482913 입니다', '482913') })).toBe('whole-node');
  });

  it('토큰 안의 일부는 화면에 보인 것이 아니다: n20123 속의 123', () => {
    expect(derivedReason('123', '숫자 입력', { shown: shown('n20123') })).toBeUndefined();
  });

  it('데이터 모양이 아닌 단어는 문장 속에 있어도 읽어 옮긴 값으로 보지 않는다("하나"가 "하나 더 보기" 에 있다)', () => {
    expect(derivedReason('하나', '메모에 숫자를 적는다', { shown: shown('하나 더 보기') })).toBeUndefined();
  });
});

describe('derivedReason — 날짜·시각, 픽셀', () => {
  it('date: 날짜·시각은 모델이 오늘을 기준으로 셈한다', () => {
    for (const v of ['2026-11-28', '2026.11.28', '11/28/2026', '9:30', '2026년 11월 28일', '11월 28일']) expect(derivedReason(v, '일정 날짜를 오늘로 입력', { shown: shown('일정') }), v).toBe('date');
  });

  it('날짜처럼 보이지 않는 숫자는 date 가 아니다', () => {
    expect(derivedReason('5', '수량 5개 입력', { shown: shown('수량') })).toBeUndefined();
    expect(derivedReason('010-1234-5678', '전화번호 입력', { shown: shown('전화번호') })).toBeUndefined();
  });

  it('pixels: 모델이 스크린샷을 받았고 목표에 없는 값이면 그림에서 읽었을 수 있다', () => {
    expect(derivedReason('77', '숫자 입력', { shown: shown('숫자'), pixels: true })).toBe('pixels');
    expect(derivedReason('77', '숫자 77 입력', { shown: shown('숫자'), pixels: true })).toBeUndefined(); // 목표에 있으면 재생
  });
});

describe('derivedJoinReason — 여러 칸에 나눠 친 코드', () => {
  it('한 자리씩 나눠 친 값은 이어 붙이면 화면의 코드와 같다', () => {
    expect(derivedJoinReason('482913', '인증 코드를 입력', shown('인증 코드 482913'))).toBe('minted-token');
    expect(derivedJoinReason('482913', '인증 코드를 입력', shown('482913'))).toBe('whole-node');
  });

  it('이어 붙인 값이 목표에 적혀 있으면 재생한다', () => {
    expect(derivedJoinReason('482913', '인증 코드 482913 입력', shown('482913'))).toBeUndefined();
  });

  it('이어 붙인 값이 화면에 없으면 판정하지 않는다', () => {
    expect(derivedJoinReason('abc', '입력', shown('입력칸'))).toBeUndefined();
  });
});

describe('shownTexts — 모델이 본 글자', () => {
  const tree: SemanticNode = { ref: '@e0', role: 'root', children: [
    { ref: '@e1', role: 'text', text: '인증 코드 482913' },
    { ref: '@e2', role: 'button', name: '확인' },
    { ref: '@e3', role: 'textbox', name: '코드', text: '이전에 친 값', value: '이전에 친 값' }, // 입력칸의 글자는 담긴 내용이다: 이름만
    { ref: '@e4', role: 'textbox', name: '비밀번호', text: 'hunter2', states: { secure: true } }, // secure 는 보이지 않는다
    { ref: '@e5', role: 'group', children: [{ ref: '@e6', role: 'text', name: '안쪽', text: '안쪽 글자' }] },
  ] };

  it('이름과 글자를 각각(이름에 라벨, 글자에 코드가 따로 있는 노드가 있다), 입력칸은 이름만, secure 노드는 뺀다', () => {
    expect(shownTexts(tree)).toEqual(['인증 코드 482913', '확인', '코드', '안쪽', '안쪽 글자']);
  });
});
