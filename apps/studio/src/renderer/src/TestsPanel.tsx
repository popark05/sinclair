// 테스트 탭(studio-2 03): 테스트 폴더의 *.sinclair.ts 목록 → 고르면 편집기에. 고치면 저장 안 됨 표시, ⌘S·저장 버튼, 새 파일·이름 바꾸기.
// 파일 접근은 메인 프로세스가 테스트 폴더 안으로만 한다(api.tests). 실행(04): 지금 기기로 파일·테스트 하나, 저장 안 된 내용은 먼저 저장.
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Text } from '@astryxdesign/core/Text';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Selector } from '@astryxdesign/core/Selector';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useTestRun } from './useTestRun.ts';
import { Banner } from '@astryxdesign/core/Banner';
import { OutcomeIcon, type Activity, type ActivityState } from './activity.tsx';
import { useCommands } from './useCommands.ts';
import { RunPanel, statusText } from './RunPanel.tsx';
import { ProblemBanner, type Problem } from './problem.tsx';
import type { StudioApi } from '../../shared/studio-ipc.ts';
// Monaco 는 크다(TS 워커 12MB): 파일을 처음 열 때 불러온다
const CodeEditor = lazy(() => import('./CodeEditor.tsx').then((m) => ({ default: m.CodeEditor })));

/** 파일 목록 칸 폭(토큰으로) */
const styles = { fileColumn: { width: 'calc(var(--spacing-8) * 8)' }, runArea: { maxHeight: '40%' } };
const SUFFIX = '.sinclair.ts';
export const NEW_TEST_TEMPLATE = `import { test } from '@sinclair/runner';

test('새 테스트', async ({ app, screen, expect, agent }) => {
  // await app.restart('앱 id');
});
`;
/** 사람이 친 이름 → 테스트 파일 경로(확장자 붙임, 앞뒤 공백·슬래시 정리) */
export const toTestPath = (name: string): string => { const n = name.trim().replace(/^\/+|\/+$/g, ''); return n.endsWith(SUFFIX) ? n : `${n}${SUFFIX}`; };
/** 멈춤 안내: 어디서(테스트·단계)와 실패 사유. 왜 멈췄는지는 제목이 말한다 */
export const pausedText = (p: { reason: 'step' | 'failure'; at: { testId: string; attemptNo: number; instruction?: string; error?: string } }): string =>
  `‘${p.at.testId}’${p.at.attemptNo > 1 ? ` ${p.at.attemptNo}번째 시도` : ''}${p.at.instruction ? ` · ${p.at.instruction}` : ''}${p.at.error ? ` · ${p.at.error}` : ''}`;
export const pausedTitle = (reason: 'step' | 'failure'): string => (reason === 'step' ? '다음 단계 앞에서 멈췄어요' : '실패한 자리에서 멈췄어요');

export function TestsPanel({ api, deviceId = '', onBusyChange, onActivity, onOpenTrace, active, onOpenSettings }: { onOpenSettings?: () => void; api: StudioApi; /** 탭이 보이는가 — 다시 보일 때 목록을 새로 읽는다(그 사이 'Cycle 로 실행'·밖에서 만든 파일) */ active?: boolean; /** 실행할 기기(툴바에서 고른 것) */ deviceId?: string; /** 실행 중 여부(Workspace 가 화면 폴링을 멈춘다) */ onBusyChange?: (busy: boolean) => void; /** 탭의 점과 아래 상태 줄 */ onActivity?: (a: Activity | undefined) => void; /** 끝난 실행의 트레이스 열기(06) */ onOpenTrace?: (runId: string) => void }) {
  const tests = api.tests!;
  const [dir, setDir] = useState('');
  const [files, setFiles] = useState<string[]>([]);
  const [open, setOpen] = useState<{ file: string; saved: string; text: string } | undefined>();
  const [newName, setNewName] = useState('');
  const [renameTo, setRenameTo] = useState('');
  const [problem, setProblem] = useState<Problem>();
  const dirty = open !== undefined && open.text !== open.saved;

  const refresh = useCallback(async () => { const r = await tests.list(); setDir(r.dir); setFiles(r.files); }, [tests]);
  useEffect(() => { if (active !== false) void refresh().catch((e: unknown) => setProblem({ title: '테스트 폴더를 읽지 못했어요', error: e })); }, [refresh, active]);
  const run = useTestRun(api);
  const [testNames, setTestNames] = useState<string[]>([]);
  const [pick, setPick] = useState('');
  const [stepMode, setStepMode] = useState(false);
  const [pauseOnFailure, setPauseOnFailure] = useState(true);
  // 멈춘 동안은 기기를 놓는다: 화면 폴링이 다시 돌아 기기 화면·Inspector 가 그 순간을 보인다(05)
  const busy = run.state.running && !run.state.paused;
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  // 연 파일의 테스트 목록('이 테스트 실행' 선택지). 저장한 내용 기준(작업 프로세스가 파일을 불러 본다)
  useEffect(() => {
    if (!open?.file || !api.testRun) { setTestNames([]); return; }
    let alive = true;
    void api.testRun.list(open.file).then((l) => { if (alive) { setTestNames(l.filter((t) => !t.skip).map((t) => t.name)); setPick(''); } }, () => { if (alive) setTestNames([]); });
    return () => { alive = false; };
  }, [api, open?.file, open?.saved]);

  const attempt = async (title: string, f: () => Promise<void>): Promise<void> => { setProblem(undefined); try { await f(); } catch (e) { setProblem({ title, error: e }); } };
  const openFile = (file: string): Promise<void> => attempt('파일을 열지 못했어요', async () => {
    if (dirty && open!.file !== file && !window.confirm(`${open!.file} 파일에 저장하지 않은 내용이 있어요. 버리고 다른 파일을 열까요?`)) return;
    const text = await tests.read(file);
    setOpen({ file, saved: text, text });
    setRenameTo(file.slice(0, -SUFFIX.length));
  });
  const saveNow = async (): Promise<void> => { if (!open) return; const text = open.text; await tests.write(open.file, text); setOpen((o) => (o ? { ...o, saved: text } : o)); };
  const save = (): Promise<void> => attempt('저장하지 못했어요', saveNow);
  /** 저장 안 된 내용은 먼저 저장하고(돌리는 것은 파일) 지금 기기로 시작 */
  const startRun = (only?: string[]): Promise<void> => attempt('실행하지 못했어요', async () => {
    if (!open || !deviceId) return;
    if (dirty) await saveNow();
    await run.start({ deviceId, file: open.file, ...(only ? { only } : {}), ...(stepMode ? { stepMode: true } : {}), ...(pauseOnFailure ? { pauseOnFailure: true } : {}) });
  });
  // 탭의 점과 아래 상태 줄
  const { running, paused, done, error: runError } = run.state;
  const activityText = paused ? `${pausedTitle(paused.reason)} · ${paused.at.testId}` : statusText(run.state);
  const activityState: ActivityState | undefined = running ? (paused ? 'paused' : 'running') : runError || done?.summary.failed || done?.summary.blocked ? 'fail' : done ? 'ok' : undefined;
  useEffect(() => { onActivity?.(activityState ? { state: activityState, text: activityText } : undefined); }, [activityState, activityText, onActivity]);
  useCommands(api, active !== false, { save: () => { if (dirty) void save(); }, run: () => { if (paused) void run.resume('continue'); else if (!running) void startRun(pick ? [pick] : undefined); }, stop: () => { if (running) void run.stop(); } });
  const create = (): Promise<void> => attempt('파일을 만들지 못했어요', async () => { const file = toTestPath(newName); await tests.create(file, NEW_TEST_TEMPLATE); setNewName(''); await refresh(); await openFile(file); });
  const rename = (): Promise<void> => attempt('이름을 바꾸지 못했어요', async () => {
    if (!open) return;
    const to = toTestPath(renameTo);
    if (to === open.file) return;
    const from = open.file;
    await tests.rename(from, to);
    // 기다리는 동안 고친 내용을 덮지 않게 그때의 상태에서 이름만 바꾼다(코드 리뷰 c5)
    setOpen((o) => (o && o.file === from ? { ...o, file: to } : o));
    await refresh();
  });

  return (
    <Stack direction="horizontal" gap={0} height="100%">
      <StackItem size="static" style={styles.fileColumn} isScrollable>
        <Stack direction="vertical" gap={2} padding={2}>
          <Text type="supporting" color="secondary" maxLines={2}>{dir}</Text>
          <TextInput label="새 파일 이름" isLabelHidden size="sm" placeholder="새 파일 이름(예: shop/cart)" value={newName} onChange={setNewName} />
          <Button label="새 파일" size="sm" variant="secondary" isDisabled={!newName.trim()} onClick={() => void create()} />
          {files.length ? (
            <List>{files.map((f) => <ListItem key={f} label={f} isSelected={open?.file === f} onClick={() => void openFile(f)} />)}</List>
          ) : <Text type="supporting" color="secondary">아직 테스트 파일이 없어요</Text>}
        </Stack>
      </StackItem>
      <StackItem size="fill">
        {open ? (
          <Stack direction="vertical" gap={1} height="100%">
            <Stack direction="horizontal" gap={2} padding={1}>
              <StackItem size="fill"><Text type="supporting" maxLines={1}>{open.file}{dirty ? ' ● 저장 안 됨' : ''}</Text></StackItem>
              <Button label="저장" size="sm" variant="secondary" isDisabled={!dirty} onClick={() => void save()} />
            </Stack>
            {api.testRun ? (
              <Stack direction="vertical" gap={1} padding={1}>
                <Stack direction="horizontal" gap={1}>
                  <Button label="파일 실행" size="sm" variant="primary" isDisabled={!deviceId || run.state.running} onClick={() => void startRun()} />
                  <CheckboxInput label="한 단계씩" size="sm" value={stepMode} onChange={setStepMode} isDisabled={run.state.running} />
                  <CheckboxInput label="실패에서 멈춤" size="sm" value={pauseOnFailure} onChange={setPauseOnFailure} isDisabled={run.state.running} />
                  {run.state.running ? <Button label="중지" size="sm" variant="secondary" onClick={() => void run.stop()} /> : null}
                  {!deviceId ? <Text type="supporting" color="secondary">위에서 기기를 고르면 실행할 수 있어요</Text> : null}
                </Stack>
                <Stack direction="horizontal" gap={1}>
                  <StackItem size="fill">
                    <Selector label="실행할 테스트" isLabelHidden size="sm" variant="secondary" placeholder={testNames.length ? '테스트 하나만 고르기' : '테스트가 없어요'}
                      options={testNames.map((n) => ({ value: n, label: n }))} value={pick} onChange={(v) => setPick(v ?? '')} isDisabled={!testNames.length || run.state.running} />
                  </StackItem>
                  <Button label="이 테스트 실행" size="sm" variant="secondary" isDisabled={!deviceId || !pick || run.state.running} onClick={() => void startRun([pick])} />
                </Stack>
                {run.state.paused ? (
                  <Banner role="status" aria-label="멈춤" status="warning" icon={<OutcomeIcon outcome="paused" />} title={pausedTitle(run.state.paused.reason)}
                    description={<Stack direction="vertical" gap={1}><Text maxLines={3}>{pausedText(run.state.paused)}</Text><Text type="supporting" color="secondary">기기 화면과 화면 트리에서 멈춘 순간을 볼 수 있어요</Text></Stack>}
                    endContent={<Stack direction="horizontal" gap={1}>
                      <Button label="다음 단계" size="sm" variant="secondary" onClick={() => void run.resume('step')} />
                      <Button label="계속" size="sm" variant="primary" onClick={() => void run.resume('continue')} />
                    </Stack>} />
                ) : null}
              </Stack>
            ) : null}
            <Stack direction="horizontal" gap={1} padding={1}>
              <StackItem size="fill"><TextInput label="새 이름" isLabelHidden size="sm" placeholder="새 이름" value={renameTo} onChange={setRenameTo} /></StackItem>
              <Button label="이름 바꾸기" size="sm" variant="secondary" onClick={() => void rename()} />
            </Stack>
            <StackItem size="fill">
              <Suspense fallback={<Text type="supporting" color="secondary">편집기를 불러오고 있어요</Text>}>
                <CodeEditor path={open.file} value={open.text} onChange={(text) => setOpen((o) => (o ? { ...o, text } : o))} onSave={() => void save()} />
              </Suspense>
            </StackItem>
            {/* 실행 패널은 편집기를 밀어내지 않게 높이 상한을 두고 그 안에서 스크롤 */}
            <StackItem size="static" isScrollable style={styles.runArea}><RunPanel state={run.state} onOpenTrace={onOpenTrace} onOpenSettings={onOpenSettings} /></StackItem>
          </Stack>
        ) : <EmptyState title="테스트 파일을 골라 주세요" description="왼쪽에서 파일을 고르거나 새로 만들 수 있어요" />}
        {problem ? <ProblemBanner problem={problem} onOpenSettings={onOpenSettings} onDismiss={() => setProblem(undefined)} /> : null}
      </StackItem>
    </Stack>
  );
}
