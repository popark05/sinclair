// 녹화 캐시(recording-cache 10): 실행마다 바뀌는 글자는 끝 anchor·gone 으로 쓰지 않는다 — 다음 실행에 어긋나 재생이 헛되이 이어받기로 간다.
import { describe, it, expect } from 'vitest';
import type { SemanticNode } from '@sinclair/protocol';
import { isVolatileLabel, endAnchors, goneAnchors } from '../src/index.ts';

describe('isVolatileLabel', () => {
  it.each([
    '5분 전', '3시간 전', '2일 전', '1주 전', '방금', '방금 전', '어제', '오늘', '내일', '그저께', '이번 주',
    '3건', '12개', '5명', '1회', '총 7곡',
    '11월 28일', '5월', '3일', '2026년', '2026.11.28', '11/28', '9:30', '오전 9시', '오후 3시 30분', '5:42pm', '3pm',
    'just now', '5 minutes ago', '2 hours ago', 'yesterday', 'Today', 'tomorrow', '3 results', '12 items',
    '남은 시간 12:30', 'Page 12',
    // 실기기 YouTube(recording-cache 12)에서 gone 에 들어간 배지 개수: 알림 아이콘의 읽지 않은 수
    // 실기기 iPhone 설정(recording-cache 12)에서 gone 에 들어간 숫자만 있는 배지 라벨
    '2', '1', '9', '0',
    '알림, 9+', '알림, 3', '채팅 (2)', '메시지 5+', 'Notifications, 9+',
  ])('바뀌는 글자: %s', (label) => expect(isVolatileLabel(label)).toBe(true));

  it.each([
    '로그인', '삭제했습니다', '환영합니다', '검색 결과', '설정', 'Sinclair 로그인', '확인', 'Welcome back', 'Save changes', '자동 로그인', '일정 추가', '오늘의 추천', '주문 내역', 'Wi-Fi 6 설정', '알림 설정',
  ])('정적 라벨: %s', (label) => expect(isVolatileLabel(label)).toBe(false));
});

describe('endAnchors · goneAnchors 는 바뀌는 글자를 쓰지 않는다', () => {
  const hide = (s: string) => s;
  const screen = (...labels: string[]): SemanticNode => ({ ref: '@e0', role: 'root', children: labels.map((l, i) => ({ ref: `@n${i}`, role: 'text', text: l })) });

  it('끝 anchor: 5분 전·어제·3건 은 빠지고 정적 글자만 남는다', () => {
    const end = screen('저장했습니다', '5분 전', '어제', '검색 결과 3건', '확인');
    expect(endAnchors(screen('설정'), end, hide).map((t) => t.label)).toEqual(['저장했습니다', '확인']);
  });

  it('gone: 같은 규칙', () => {
    const start = screen('메모 삭제', '방금', '3시간 전', '취소');
    expect(goneAnchors(start, { ref: '@e0', role: 'root' }, hide).map((t) => t.label)).toEqual(['메모 삭제', '취소']);
  });
});
