// 실행 패널(studio-2 04): 지금 실행의 상태 한 줄, 스텝 줄(테스트 머리·✓/✗·시간), 끝나면 테스트별 결과.
import { List, ListItem } from '@astryxdesign/core/List';
import { Stack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { OutcomeIcon, secondsText, useElapsed, type Outcome } from './activity.tsx';
import type { TestRunState } from './useTestRun.ts';
import { ProblemBanner, type Problem } from './problem.tsx';
import { errorCodeText, RESULT_LABEL } from './labels.ts';

const styles = { row: { alignItems: 'center' } } as const;
const secs = (ms?: number): string => (ms === undefined ? '' : `${(ms / 1000).toFixed(1)}초`);

export function statusText(s: TestRunState): string {
  if (s.error) return '실행하지 못했어요';
  if (s.done) {
    const m = s.done.summary;
    return `끝났어요: 통과 ${m.passed} · 실패 ${m.failed}${m.blocked ? ` · 막힘 ${m.blocked}` : ''}${m.skipped ? ` · 건너뜀 ${m.skipped}` : ''}${s.done.cancelled ? ' · 중지했어요' : ''}`;
  }
  if (s.paused) return '멈춰 있어요';
  if (s.running) return `실행하고 있어요 · ${s.rows.filter((r) => !r.header).length}단계`;
  return '';
}

/** 결과 하나의 기호 */
export const outcomeOf = (r: string): Outcome => (r === 'passed' ? 'ok' : r === 'failed' ? 'fail' : r === 'blocked' ? 'blocked' : 'skipped');
const stateOf = (s: TestRunState): Outcome | 'running' => (s.running ? (s.paused ? 'paused' : 'running') : s.error || s.done?.summary.failed ? 'fail' : s.done?.summary.blocked || s.done?.cancelled ? 'blocked' : 'ok');

export function RunPanel({ state, onOpenTrace, onOpenSettings }: { state: TestRunState; onOpenSettings?: (() => void) | undefined; /** 끝난 실행의 트레이스를 연다(트레이스 탭) */ onOpenTrace?: ((runId: string) => void) | undefined }) {
  const elapsed = useElapsed(state.running);
  if (!state.running && !state.done && !state.error) return null;
  return (
    <Stack as="section" aria-label="실행" direction="vertical" gap={1} padding={1}>
      <Stack direction="horizontal" gap={2} style={styles.row}>
        <OutcomeIcon outcome={stateOf(state)} />
        <Text role="status" aria-label="실행 상태" hasTabularNumbers>{statusText(state)}{state.running && !state.paused ? ` · ${secondsText(elapsed)}` : ''}</Text>
        {state.done?.traceDir && state.runId && onOpenTrace ? <Button label="트레이스 보기" size="sm" variant="secondary" onClick={() => onOpenTrace(state.runId!)} /> : null}
      </Stack>
      {state.error ? <ProblemBanner problem={{ title: '테스트를 실행하지 못했어요', error: state.error }} onOpenSettings={onOpenSettings} /> : null}
      {state.done?.tests.length ? (
        <List aria-label="실행 결과">
          {state.done.tests.map((t) => <ListItem key={t.name} startContent={<OutcomeIcon outcome={outcomeOf(t.result)} />} label={`${t.name} · ${RESULT_LABEL[t.result] ?? t.result}${t.errorCode ? ` · ${errorCodeText(t.errorCode)}` : ''}`} description={t.error ?? ''} />)}
        </List>
      ) : null}
      <List aria-label="실행 단계">
        {state.rows.map((r) => r.header
          ? <ListItem key={r.key} label={`${r.testId}${r.attemptNo && r.attemptNo > 1 ? ` (${r.attemptNo}번째 시도)` : ''}`}
              {...(r.ended ? { startContent: <OutcomeIcon outcome={outcomeOf(r.ended.result)} />, endContent: <Text type="supporting" color="secondary">{`${RESULT_LABEL[r.ended.result]}${r.ended.errorCode ? ` · ${errorCodeText(r.ended.errorCode)}` : ''}`}</Text> } : {})} />
          : <ListItem key={r.key} startContent={<OutcomeIcon outcome={r.failed ? 'fail' : 'ok'} />} label={r.instruction} endContent={<Text type="supporting" color="secondary">{secs(r.durationMs)}</Text>} />)}
      </List>
    </Stack>
  );
}
