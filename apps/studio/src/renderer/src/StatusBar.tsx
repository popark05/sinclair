// 아래 한 줄 상태: 기기 연결, 지금 하는 일(다른 탭이면 바로 가기), 로그 보기. 세 탭이 같은 한 줄만 보이던 로그 드로어 대신이다.
// 로그는 이 창에서 있었던 일(하는 일마다 상태가 바뀔 때)과 작업 프로세스 상태.
import type { CSSProperties } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { Button } from '@astryxdesign/core/Button';
import { List, ListItem } from '@astryxdesign/core/List';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Text } from '@astryxdesign/core/Text';
import { TAB_LABEL, type TabId } from '../../shared/commands.ts';
import type { WorkerStatus } from '../../shared/studio-ipc.ts';
import { ActivityDot, OutcomeIcon, type Activity } from './activity.tsx';

/** Studio 가 하는 일의 종류와, 그것을 볼 수 있는 탭 */
export const JOBS = { explore: { name: '탐색', tab: 'map' }, session: { name: '세션', tab: 'map' }, tests: { name: '테스트', tab: 'tests' }, impact: { name: '변경 영향', tab: 'impact' }, recordings: { name: '녹화', tab: 'recordings' } } as const satisfies Record<string, { name: string; tab: TabId }>;
export type JobId = keyof typeof JOBS;
export interface LogEntry { n: number; at: string; job: JobId; activity: Activity }
/** 남기는 로그 줄 수 */
export const LOG_MAX = 300;

const styles: Record<string, CSSProperties> = {
  bar: { borderTop: '1px solid var(--color-border)', paddingBlock: 'var(--spacing-1)', paddingInline: 'var(--spacing-3)', flexShrink: 0, alignItems: 'center' },
  group: { alignItems: 'center', minWidth: 0 },
  log: { borderTop: '1px solid var(--color-border)', flexShrink: 0, maxHeight: '35vh', overflow: 'auto' },
};

export function workerStatusText(s: WorkerStatus): string {
  if (s.state === 'starting') return '띄우는 중이에요';
  if (s.state === 'ready') return `준비됐어요 · Node ${s.node ?? '?'} · pid ${s.pid ?? '?'}`;
  return `멈췄어요${s.error ? ` · ${s.error}` : ''}`;
}

export function LogView({ entries, worker }: { entries: LogEntry[]; worker: WorkerStatus }) {
  return (
    <Stack as="section" aria-label="로그" direction="vertical" style={styles.log}>
      <List density="compact">
        <ListItem label={`작업 프로세스 ${workerStatusText(worker)}`} />
        {/* 최근 것이 위로 */}
        {entries.toReversed().map((e) => (
          <ListItem key={e.n} startContent={<OutcomeIcon outcome={e.activity.state === 'running' ? 'skipped' : e.activity.state} />} label={`${JOBS[e.job].name} · ${e.activity.text}`} endContent={<Text type="supporting" color="secondary" hasTabularNumbers>{e.at}</Text>} />
        ))}
      </List>
    </Stack>
  );
}

export function StatusBar({ deviceLabel, worker, current, activeTab, onGo, isLogOpen, onToggleLog }: {
  deviceLabel: string; worker: WorkerStatus; /** 도는 일이나 멈춘 일(없으면 방금 끝난 일) */ current?: { job: JobId; activity: Activity } | undefined; activeTab: TabId; onGo(tab: TabId): void; isLogOpen: boolean; onToggleLog(): void;
}) {
  const tab = current && JOBS[current.job].tab;
  return (
    <Stack as="section" aria-label="상태" direction="horizontal" gap={4} style={styles.bar}>
      <Stack direction="horizontal" gap={2} style={styles.group}>
        <StatusDot variant={worker.state === 'exited' ? 'error' : deviceLabel ? 'success' : 'neutral'} label="기기 상태" />
        <Text type="supporting" maxLines={1}>{worker.state === 'exited' ? '작업 프로세스가 멈췄어요. 스튜디오를 다시 켜 주세요' : worker.state === 'starting' ? '준비하고 있어요' : deviceLabel ? `${deviceLabel} 연결됨` : '기기 없음'}</Text>
      </Stack>
      <StackItem size="fill">
        <Stack direction="horizontal" gap={2} style={styles.group}>
          {current ? <ActivityDot state={current.activity.state} /> : null}
          <Text role="status" aria-label="지금 하는 일" type="supporting" color={current ? 'primary' : 'secondary'} maxLines={1}>{current ? `${JOBS[current.job].name} · ${current.activity.text}` : '대기 중'}</Text>
          {tab && tab !== activeTab ? <Button label={`${TAB_LABEL[tab]} 탭으로 이동`} size="sm" variant="ghost" onClick={() => onGo(tab)}>이동</Button> : null}
        </Stack>
      </StackItem>
      <Button label={isLogOpen ? '로그 닫기' : '로그 보기'} size="sm" variant="ghost" aria-expanded={isLogOpen} onClick={onToggleLog} />
    </Stack>
  );
}
