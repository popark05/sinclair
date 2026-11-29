// 실행 패널(studio-2 04): 지금 실행의 상태 한 줄, 스텝 줄(테스트 머리·✓/✗·시간), 끝나면 테스트별 결과.
import { List, ListItem } from '@astryxdesign/core/List';
import { Stack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import type { TestRunState } from './useTestRun.ts';

const RESULT: Record<string, string> = { passed: '통과', failed: '실패', blocked: '막힘', skipped: '건너뜀' };
const secs = (ms?: number): string => (ms === undefined ? '' : `${(ms / 1000).toFixed(1)}초`);

export function statusText(s: TestRunState): string {
  if (s.error) return `실행 오류: ${s.error}`;
  if (s.done) {
    const m = s.done.summary;
    return `끝: 통과 ${m.passed} · 실패 ${m.failed}${m.blocked ? ` · 막힘 ${m.blocked}` : ''}${m.skipped ? ` · 건너뜀 ${m.skipped}` : ''}${s.done.cancelled ? ' · 중지됨' : ''}`;
  }
  if (s.running) return `실행 중 · 스텝 ${s.rows.filter((r) => !r.header).length}`;
  return '';
}

export function RunPanel({ state, onOpenTrace }: { state: TestRunState; /** 끝난 실행의 트레이스를 연다(트레이스 탭) */ onOpenTrace?: ((runId: string) => void) | undefined }) {
  if (!state.running && !state.done && !state.error) return null;
  return (
    <Stack as="section" aria-label="실행" direction="vertical" gap={1} padding={1}>
      <Stack direction="horizontal" gap={2}>
        <Text role="status" aria-label="실행 상태" type="supporting">{statusText(state)}</Text>
        {state.done?.traceDir && state.runId && onOpenTrace ? <Button label="트레이스 보기" size="sm" variant="secondary" onClick={() => onOpenTrace(state.runId!)} /> : null}
      </Stack>
      <List aria-label="실행 스텝">
        {state.rows.map((r) => r.header
          ? <ListItem key={r.key} label={`${r.testId}${r.attemptNo && r.attemptNo > 1 ? ` (시도 ${r.attemptNo})` : ''}`} />
          : <ListItem key={r.key} label={`${r.failed ? '✗' : '✓'} ${r.instruction}`} endContent={<Text type="supporting" color="secondary">{secs(r.durationMs)}</Text>} />)}
      </List>
      {state.done?.tests.length ? (
        <List aria-label="실행 결과">
          {state.done.tests.map((t) => <ListItem key={t.name} label={`${t.name} — ${RESULT[t.result] ?? t.result}${t.errorCode ? ` (${t.errorCode})` : ''}`} description={t.error ?? ''} />)}
        </List>
      ) : null}
    </Stack>
  );
}
