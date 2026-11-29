// Trace Viewer(studio-2 06): Studio 실행(또는 고른 폴더)의 트레이스 — 시도를 고르고, 타임라인에서 스텝을 고르면 그 뒤 화면(조작한 노드 테두리)·오류·act 턴.
// 그 스텝의 트리는 onStepView 로 Inspector 에 넘긴다(읽기 전용 — 기기 화면은 그대로 라이브). 스크린샷·트리는 고를 때 하나씩 받는다.
import { useEffect, useMemo, useState } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import type { StudioApi, StudioSnapshot, TraceLoad } from '../../shared/studio-ipc.ts';

type Attempt = TraceLoad['attempts'][number];
type Step = Attempt['trace']['steps'][number];
const RESULT: Record<string, string> = { passed: '통과', failed: '실패', blocked: '막힘', skipped: '건너뜀' };
const CACHE: Record<string, string> = { replayed: '재생', 'handed-off': '이어받음' };
const secs = (ms: number): string => `${(ms / 1000).toFixed(1)}초`;
const styles = {
  frame: { position: 'relative' as const, alignSelf: 'start' as const, maxWidth: '100%' },
  shot: { display: 'block', maxWidth: '100%', maxHeight: '60vh', objectFit: 'contain' as const },
  box: { position: 'absolute' as const, border: '2px solid var(--color-accent)', background: 'color-mix(in srgb, var(--color-accent) 12%, transparent)', borderRadius: 'var(--radius-1)', pointerEvents: 'none' as const },
};
const stepLabel = (s: Step): string => `${s.error ? '✗' : '✓'} ${s.index + 1}. ${s.kind} ${s.instruction}`;
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function TraceViewer({ api, runId, onStepView }: { api: StudioApi; /** 열 Studio 실행(없으면 폴더 열기로) */ runId?: string | undefined; onStepView?: (s: StudioSnapshot | undefined) => void }) {
  const [loaded, setLoaded] = useState<TraceLoad | undefined>();
  const [attemptId, setAttemptId] = useState('');
  const [stepIndex, setStepIndex] = useState<number | undefined>();
  const [shot, setShot] = useState<{ png: string; size?: { w: number; h: number } } | undefined>();
  const [error, setError] = useState('');

  const show = (l: TraceLoad): void => {
    setLoaded(l);
    // 실패한 시도가 있으면 그것부터(보러 온 이유), 없으면 첫 시도
    setAttemptId((l.attempts.find((a) => a.trace.result === 'failed' || a.trace.result === 'blocked') ?? l.attempts[0])?.attemptId ?? '');
    setStepIndex(undefined); setShot(undefined); onStepView?.(undefined);
  };
  useEffect(() => {
    if (!runId || !api.trace) return;
    let alive = true;
    void api.trace.load(runId).then((l) => { if (alive) show(l); }, (e: unknown) => { if (alive) setError(message(e)); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, runId]);

  const attempt = useMemo(() => loaded?.attempts.find((a) => a.attemptId === attemptId), [loaded, attemptId]);
  const step = attempt && stepIndex !== undefined ? attempt.trace.steps.find((s) => s.index === stepIndex) : undefined;

  const pickStep = async (s: Step): Promise<void> => {
    if (!loaded || !attempt) return;
    setStepIndex(s.index); setShot(undefined); setError('');
    try {
      const png = s.screenshot ? await api.trace!.file(loaded.handle, attempt.attemptId, s.screenshot) : undefined;
      const tree = s.tree ? await api.trace!.file(loaded.handle, attempt.attemptId, s.tree) : undefined;
      const data = png?.kind === 'png' ? png.data : undefined;
      if (data) setShot({ png: data });
      if (tree?.kind === 'tree') onStepView?.({ png: data ?? '', root: tree.root, capturedAt: attempt.trace.startedAt });
    } catch (e) { setError(message(e)); }
  };
  const openDir = async (): Promise<void> => { setError(''); try { const l = await api.trace!.openDir(); if (l) show(l); } catch (e) { setError(message(e)); } };

  // 조작한 노드 테두리: 기기 픽셀 rect → 그림 크기 대비 비율(그림이 줄어도 맞는다)
  const box = step?.target && shot?.size ? { left: `${(step.target.x / shot.size.w) * 100}%`, top: `${(step.target.y / shot.size.h) * 100}%`, width: `${(step.target.width / shot.size.w) * 100}%`, height: `${(step.target.height / shot.size.h) * 100}%` } : undefined;
  const boxTest = step?.target && shot && !shot.size; // jsdom: 그림 크기를 모르면 자리만 표시(테스트)

  return (
    <Stack as="section" aria-label="트레이스" direction="vertical" gap={2} padding={2} height="100%">
      <Stack direction="horizontal" gap={2}>
        <Button label="트레이스 폴더 열기" size="sm" variant="secondary" onClick={() => void openDir()} />
        {loaded?.attempts.length ? (
          <StackItem size="fill">
            <Selector label="시도" isLabelHidden size="sm" variant="secondary" value={attemptId}
              options={loaded.attempts.map((a) => ({ value: a.attemptId, label: `${a.trace.testId}${a.trace.attemptNo > 1 ? ` (시도 ${a.trace.attemptNo})` : ''} — ${RESULT[a.trace.result] ?? a.trace.result}${a.trace.errorCode ? ` ${a.trace.errorCode}` : ''}` }))}
              onChange={(v) => { if (v) { setAttemptId(v); setStepIndex(undefined); setShot(undefined); onStepView?.(undefined); } }} />
          </StackItem>
        ) : null}
      </Stack>
      {loaded?.problems.length ? <Text type="supporting" color="secondary" maxLines={3}>건너뛴 트레이스: {loaded.problems.join(' · ')}</Text> : null}
      {error ? <Text role="alert">오류: {error}</Text> : null}
      {!attempt ? (
        <EmptyState title="트레이스가 없음" description="테스트 탭에서 실행한 뒤 '트레이스 보기' 를 누르거나 트레이스 폴더를 여세요" />
      ) : (
        <Stack direction="horizontal" gap={2}>
          <StackItem size="fill" isScrollable>
            <List aria-label="타임라인">
              {attempt.trace.steps.map((s) => (
                <ListItem key={s.index} label={stepLabel(s)} isSelected={s.index === stepIndex} onClick={() => void pickStep(s)}
                  endContent={<Text type="supporting" color="secondary">{`${s.cache && CACHE[s.cache] ? `${CACHE[s.cache]} · ` : ''}${secs(s.durationMs)}`}</Text>} />
              ))}
            </List>
          </StackItem>
          {step ? (
            <StackItem size="fill" isScrollable>
              <Stack direction="vertical" gap={2}>
                {shot ? (
                  <Stack style={styles.frame}>
                    <img src={`data:image/png;base64,${shot.png}`} alt={`트레이스 화면 스텝 ${step.index + 1}`} style={styles.shot}
                      onLoad={(e) => { const i = e.currentTarget; if (i.naturalWidth) setShot((p) => (p ? { ...p, size: { w: i.naturalWidth, h: i.naturalHeight } } : p)); }} />
                    {box || boxTest ? <Stack aria-label="조작한 노드" style={{ ...styles.box, ...(box ?? {}) }} /> : null}
                  </Stack>
                ) : <Text type="supporting" color="secondary">{step.screenshot ? '화면 불러오는 중…' : '이 스텝의 화면이 없음'}</Text>}
                {step.error ? <Text type="supporting" maxLines={6}>{step.error}</Text> : null}
                {step.turns?.length ? (
                  <List aria-label="에이전트 턴">
                    {step.turns.map((t, i) => <ListItem key={i} label={`${t.result === 'ok' ? '✓' : '✗'} ${t.tool ?? '(툴 없음)'}${t.ref ? ` ${t.ref}` : ''}`} description={[t.change, t.detail, t.guard ? `안전망: ${t.guard}` : ''].filter(Boolean).join(' · ')} />)}
                  </List>
                ) : null}
              </Stack>
            </StackItem>
          ) : null}
        </Stack>
      )}
    </Stack>
  );
}
