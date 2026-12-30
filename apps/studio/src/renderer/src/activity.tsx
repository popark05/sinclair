// 하는 일의 상태(실행 중·멈춤·성공·실패)를 어디서나 같은 기호·색·말로: 탭의 점, 아래 상태 줄, 결과 줄.
// 색만으로 구분하지 않는다(색을 구별하기 어려운 사람도 기호와 말로 안다).
import { useEffect, useState } from 'react';
import { Icon } from '@astryxdesign/core/Icon';
import { Spinner } from '@astryxdesign/core/Spinner';
import { StatusDot, type StatusDotVariant } from '@astryxdesign/core/StatusDot';
import { CheckCircleIcon, EllipsisHorizontalCircleIcon, ExclamationTriangleIcon, MinusCircleIcon, PauseCircleIcon, XCircleIcon } from '@heroicons/react/24/solid';

export type ActivityState = 'running' | 'paused' | 'ok' | 'fail';
/** 탭 하나가 하는 일. text 는 상태 줄에 그대로 보인다 */
export interface Activity { state: ActivityState; text: string }

const DOT: Record<ActivityState, { variant: StatusDotVariant; label: string }> = {
  running: { variant: 'accent', label: '실행 중' }, paused: { variant: 'warning', label: '멈춤' }, ok: { variant: 'success', label: '성공' }, fail: { variant: 'error', label: '실패' },
};
export function ActivityDot({ state }: { state: ActivityState }) {
  return <StatusDot variant={DOT[state].variant} label={DOT[state].label} isPulsing={state === 'running'} tooltip={DOT[state].label} />;
}

const OUTCOME = {
  ok: [CheckCircleIcon, 'success'], fail: [XCircleIcon, 'error'], blocked: [ExclamationTriangleIcon, 'warning'], paused: [PauseCircleIcon, 'warning'], skipped: [MinusCircleIcon, 'secondary'], none: [EllipsisHorizontalCircleIcon, 'disabled'],
} as const;
export type Outcome = keyof typeof OUTCOME;
export function OutcomeIcon({ outcome }: { outcome: Outcome | 'running' }) {
  if (outcome === 'running') return <Spinner size="sm" aria-label="실행 중" />;
  const [icon, color] = OUTCOME[outcome];
  return <Icon icon={icon} color={color} size="sm" />;
}

/** 도는 동안 흐른 초(1초마다). 멈추면 그 값에 머문다 */
export function useElapsed(running: boolean): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const started = Date.now();
    setSeconds(0);
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1_000);
    return () => clearInterval(timer);
  }, [running]);
  return seconds;
}
export const secondsText = (s: number): string => (s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`);
