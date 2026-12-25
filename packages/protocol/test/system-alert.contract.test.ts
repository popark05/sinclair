// 시스템 알림창 계약: 앱 위에 뜬 창은 루트의 자식 dialog(testId system-alert)로 오고, 층마다 같은 함수로 알아본다.
import { describe, it, expect } from 'vitest';
import { describeSystemAlert, isInSystemAlert, SYSTEM_ALERT_TEST_ID, systemAlertOf, type SemanticNode } from '../src/index.ts';

const alert: SemanticNode = { ref: '@e1', role: 'dialog', testId: SYSTEM_ALERT_TEST_ID, name: '소프트웨어 업데이트', children: [
  { ref: '@e2', role: 'text', text: '6초 후에 설치를 시작합니다' }, { ref: '@e3', role: 'button', name: '지금 설치' }, { ref: '@e4', role: 'button', name: '나중에' },
] };
const root: SemanticNode = { ref: '@e0', role: 'root', children: [alert, { ref: '@e5', role: 'button', name: '일반' }] };

describe('시스템 알림창', () => {
  it('루트의 자식 중 표시가 있는 dialog 만 알림창이다: 앱 자신의 대화상자나 깊은 곳의 같은 testId 는 아니다', () => {
    expect(systemAlertOf(root)).toBe(alert);
    expect(systemAlertOf({ ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'dialog', name: '앱 대화상자' }] })).toBeUndefined();
    expect(systemAlertOf({ ref: '@e0', role: 'root', children: [{ ref: '@e1', role: 'group', children: [alert] }] })).toBeUndefined();
    expect(systemAlertOf({ ref: '@e0', role: 'root' })).toBeUndefined();
  });

  it('제목과 버튼 이름으로 설명하고, 알림창 안의 노드인지 가린다', () => {
    expect(describeSystemAlert(alert)).toBe('"소프트웨어 업데이트"(버튼: 지금 설치, 나중에)');
    expect(describeSystemAlert({ ref: '@e1', role: 'dialog', testId: SYSTEM_ALERT_TEST_ID })).toBe('(제목 없음)');
    expect(isInSystemAlert(root, '@e3')).toBe(true);
    expect(isInSystemAlert(root, '@e1')).toBe(true);
    expect(isInSystemAlert(root, '@e5')).toBe(false);
  });
});
