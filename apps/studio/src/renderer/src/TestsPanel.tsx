// 테스트 탭(studio-2 03): 테스트 폴더의 *.sinclair.ts 목록 → 고르면 편집기에. 고치면 저장 안 됨 표시, ⌘S·저장 버튼, 새 파일·이름 바꾸기.
// 파일 접근은 메인 프로세스가 테스트 폴더 안으로만 한다(api.tests). 실행(04): 지금 기기로 파일·테스트 하나, 저장 안 된 내용은 먼저 저장.
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Text } from '@astryxdesign/core/Text';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuItem } from '@astryxdesign/core/DropdownMenu';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { EllipsisHorizontalIcon, PlusIcon } from '@heroicons/react/24/outline';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useTestRun } from './useTestRun.ts';
import { Banner } from '@astryxdesign/core/Banner';
import { OutcomeIcon, type Activity, type ActivityState } from './activity.tsx';
import { useCommands } from './useCommands.ts';
import { outcomeOf, RunPanel, statusText } from './RunPanel.tsx';
import { RESULT_LABEL } from './labels.ts';
import type { LineMark } from './CodeEditor.tsx';
import { ProblemBanner, type Problem } from './problem.tsx';
import { screenOfTest } from '@sinclair/protocol';
import type { StudioApi, TestRunResultView } from '../../shared/studio-ipc.ts';
// Monaco 는 크다(TS 워커 12MB): 파일을 처음 열 때 불러온다
const CodeEditor = lazy(() => import('./CodeEditor.tsx').then((m) => ({ default: m.CodeEditor })));

/** 파일 목록 칸 폭(토큰으로) */
const styles = { fileColumn: { width: 'calc(var(--spacing-8) * 8)' }, editorColumn: { minWidth: 'calc(var(--spacing-8) * 12)' }, runArea: { maxHeight: '40%' }, row: { alignItems: 'center' }, testRow: { paddingInlineStart: 'var(--spacing-4)' } } as const;
const SUFFIX = '.sinclair.ts';
export const NEW_TEST_TEMPLATE = `import { test } from '@sinclair/runner';

test('새 테스트', async ({ app, screen, expect, agent }) => {
  // await app.restart('앱 id');
});
`;
const isBad = (r: TestRunResultView): boolean => r.result === 'failed' || r.result === 'blocked';
/** 오류의 첫 줄만, 편집기 한 줄에 들어갈 만큼 */
const firstLine = (e: string): string => { const l = e.split('\n')[0]!.trim(); return l.length > 120 ? `${l.slice(0, 120)}…` : l; };
/** 그 이름의 테스트가 시작하는 줄. 이름을 코드로 만든 테스트는 찾지 못한다 */
export function lineOfTest(text: string, name: string): number | undefined {
  const i = text.split('\n').findIndex((l) => /\btest\b/.test(l) && ["'", '"', '`'].some((q) => l.includes(`${q}${name.replaceAll(q, `\\${q}`)}${q}`)));
  return i < 0 ? undefined : i + 1;
}
/** 사람이 친 이름 → 테스트 파일 경로(확장자 붙임, 앞뒤 공백·슬래시 정리) */
export const toTestPath = (name: string): string => { const n = name.trim().replace(/^\/+|\/+$/g, ''); return n.endsWith(SUFFIX) ? n : `${n}${SUFFIX}`; };
/** 멈춤 안내: 어디서(테스트·단계)와 실패 사유. 왜 멈췄는지는 제목이 말한다 */
export const pausedText = (p: { reason: 'step' | 'failure'; at: { testId: string; attemptNo: number; instruction?: string; error?: string } }): string =>
  `‘${p.at.testId}’${p.at.attemptNo > 1 ? ` ${p.at.attemptNo}번째 시도` : ''}${p.at.instruction ? ` · ${p.at.instruction}` : ''}${p.at.error ? ` · ${p.at.error}` : ''}`;
export const pausedTitle = (reason: 'step' | 'failure'): string => (reason === 'step' ? '다음 단계 앞에서 멈췄어요' : '실패한 자리에서 멈췄어요');

export function TestsPanel({ api, deviceId = '', onBusyChange, onActivity, onOpenTrace, onResults, onShowOnMap, active, openRequest, onOpenSettings }: { /** 끝난 테스트들의 결과(지도의 약한 곳이 쓴다) */ onResults?: (runId: string | undefined, tests: TestRunResultView[]) => void; /** 화면별 테스트가 어느 화면의 것인지 지도에서 본다 */ onShowOnMap?: (graphId: string, screen: string) => void; /** 열 파일. nonce 가 바뀔 때마다 */ openRequest?: { file: string; nonce: number } | undefined; onOpenSettings?: () => void; api: StudioApi; /** 탭이 보이는가 — 다시 보일 때 목록을 새로 읽는다(그 사이 'Cycle 로 실행'·밖에서 만든 파일) */ active?: boolean; /** 실행할 기기(툴바에서 고른 것) */ deviceId?: string; /** 실행 중 여부(Workspace 가 화면 폴링을 멈춘다) */ onBusyChange?: (busy: boolean) => void; /** 탭의 점과 아래 상태 줄 */ onActivity?: (a: Activity | undefined) => void; /** 끝난 실행의 트레이스 열기(06) */ onOpenTrace?: (runId: string) => void }) {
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
  /** 파일마다 마지막 결과(테스트 이름 → 결과). 하나만 다시 돌리면 그것만 바뀐다 */
  const [results, setResults] = useState<Record<string, Record<string, TestRunResultView>>>({});
  const [runFile, setRunFile] = useState('');
  const [failedOnly, setFailedOnly] = useState(false);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [reveal, setReveal] = useState<{ line: number; nonce: number }>();
  const finished = run.state.done;
  useEffect(() => {
    if (!finished || !runFile) return;
    // 중지해서 돌지 않은 것은 앞 결과를 둔다
    const ran = finished.tests.filter((t) => t.errorCode !== 'cancelled' && t.errorCode !== 'stopped');
    onResults?.(finished.traceDir ? run.state.runId : undefined, ran);
    setResults((r) => ({ ...r, [runFile]: { ...r[runFile], ...Object.fromEntries(ran.map((t) => [t.name, t])) } }));
  }, [finished]); // eslint-disable-line react-hooks/exhaustive-deps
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
    setRenaming(false);
    setRenameTo(file.slice(0, -SUFFIX.length));
  });
  const saveNow = async (): Promise<void> => { if (!open) return; const text = open.text; await tests.write(open.file, text); setOpen((o) => (o ? { ...o, saved: text } : o)); };
  const save = (): Promise<void> => attempt('저장하지 못했어요', saveNow);
  /** 저장 안 된 내용은 먼저 저장하고(돌리는 것은 파일) 지금 기기로 시작 */
  const startRun = (only?: string[]): Promise<void> => attempt('실행하지 못했어요', async () => {
    if (!open || !deviceId) return;
    if (dirty) await saveNow();
    setRunFile(open.file);
    await run.start({ deviceId, file: open.file, ...(only ? { only } : {}), ...(stepMode ? { stepMode: true } : {}), ...(pauseOnFailure ? { pauseOnFailure: true } : {}) });
  });
  // 탭의 점과 아래 상태 줄
  const { running, paused, done, error: runError } = run.state;
  const activityText = paused ? `${pausedTitle(paused.reason)} · ${paused.at.testId}` : statusText(run.state);
  const activityState: ActivityState | undefined = running ? (paused ? 'paused' : 'running') : runError || done?.summary.failed || done?.summary.blocked ? 'fail' : done ? 'ok' : undefined;
  useEffect(() => { onActivity?.(activityState ? { state: activityState, text: activityText } : undefined); }, [activityState, activityText, onActivity]);
  const runFromKeys = (): void => { if (paused) void run.resume('continue'); else if (!running) void startRun(pick ? [pick] : undefined); };
  useCommands(api, active !== false, { save: () => { if (dirty) void save(); }, run: runFromKeys, stop: () => { if (running) void run.stop(); } });
  const create = (): Promise<void> => attempt('파일을 만들지 못했어요', async () => { const file = toTestPath(newName); await tests.create(file, NEW_TEST_TEMPLATE); setNewName(''); setCreating(false); await refresh(); await openFile(file); });
  // 세션의 '테스트 탭에서 열기'
  useEffect(() => { if (openRequest) void refresh().then(() => openFile(openRequest.file)); }, [openRequest?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const rename = (): Promise<void> => attempt('이름을 바꾸지 못했어요', async () => {
    if (!open) return;
    const to = toTestPath(renameTo);
    if (to === open.file) { setRenaming(false); return; }
    const from = open.file;
    await tests.rename(from, to);
    // 기다리는 동안 고친 내용을 덮지 않게 그때의 상태에서 이름만 바꾼다(코드 리뷰 c5)
    setOpen((o) => (o && o.file === from ? { ...o, file: to } : o));
    setResults(({ [from]: moved, ...rest }) => (moved ? { ...rest, [to]: moved } : rest));
    setRunFile((f) => (f === from ? to : f));
    setRenaming(false);
    await refresh();
  });

  // 왼쪽 목록: 파일 아래에 연 파일의 테스트와 마지막 결과
  const failedFiles = new Set(Object.entries(results).filter(([, r]) => Object.values(r).some(isBad)).map(([f]) => f));
  const onlyFailed = failedOnly && failedFiles.size > 0;
  const shownFiles = onlyFailed ? files.filter((f) => failedFiles.has(f)) : files;
  const openResults = open ? results[open.file] ?? {} : {};
  const shownTests = onlyFailed ? testNames.filter((n) => openResults[n] && isBad(openResults[n])) : testNames;
  const runningTest = running && open?.file === runFile ? run.state.rows.findLast((r) => r.header)?.testId : undefined;
  /** 도는 동안 이미 끝난 테스트의 결과: 다음 테스트가 시작했으면 끝난 것 */
  const live = new Map<string, 'passed' | 'failed'>();
  if (running && open?.file === runFile) {
    let at = '';
    for (const r of run.state.rows) { if (r.header) { at = r.testId ?? ''; live.set(at, 'passed'); } else if (r.failed) live.set(at, 'failed'); }
    if (runningTest) live.delete(runningTest);
  }
  /** 고른 테스트가 지도의 한 화면으로 만든 것이면 그 자리 */
  const onMap = onShowOnMap && pick ? screenOfTest(pick) : undefined;
  const testRow = (name: string) => {
    const done = live.get(name);
    const r = done ? { result: done } : openResults[name];
    const isRunning = runningTest === name;
    return (
      <ListItem key={`test ${name}`} style={styles.testRow} label={name} isSelected={pick === name} isDisabled={running} onClick={() => { const off = pick === name; setPick(off ? '' : name); const line = off ? undefined : lineOfTest(open!.text, name); if (line) setReveal({ line, nonce: Date.now() }); }}
        startContent={isRunning ? <OutcomeIcon outcome={paused ? 'paused' : 'running'} /> : r ? <OutcomeIcon outcome={outcomeOf(r.result)} /> : <OutcomeIcon outcome="none" />}
        endContent={isRunning ? <Text type="supporting" color="secondary">{paused ? '멈춤' : '실행 중'}</Text> : r ? <Text type="supporting" color="secondary">{RESULT_LABEL[r.result] ?? r.result}</Text> : undefined} />
    );
  };
  const fileRow = (f: string) => {
    const r = Object.values(results[f] ?? {});
    return <ListItem key={f} label={f} isSelected={open?.file === f && !pick} {...(r.length ? { startContent: <OutcomeIcon outcome={r.some((x) => x.result === 'failed') ? 'fail' : r.some(isBad) ? 'blocked' : 'ok'} /> } : {})} onClick={() => { setPick(''); void openFile(f); }} />;
  };
  // 편집기의 표시: 멈춘 자리, 아니면 마지막 실행에서 실패한 줄들
  const marks: LineMark[] = paused && open?.file === runFile
    ? (paused.at.line ? [{ line: paused.at.line, text: `여기서 멈췄어요: ${firstLine(paused.at.error ?? '')}`, tone: 'warning' }] : [])
    : running ? [] : Object.values(openResults).flatMap((r) => (isBad(r) && r.line ? [{ line: r.line, text: `${RESULT_LABEL[r.result] ?? r.result}: ${firstLine(r.error ?? '')}`, tone: 'error' as const }] : []));

  return (
    <Stack direction="horizontal" gap={0} height="100%">
      <StackItem size="static" style={styles.fileColumn} isScrollable>
        <Stack direction="vertical" gap={2} padding={2}>
          <Stack direction="horizontal" gap={1} style={styles.row}>
            <StackItem size="fill"><Tooltip content={dir}><Text type="supporting" color="secondary" maxLines={1}>{dir}</Text></Tooltip></StackItem>
            <IconButton label="새 파일" tooltip="새 파일" size="sm" variant="ghost" icon={<Icon icon={PlusIcon} size="sm" />} aria-expanded={creating} onClick={() => setCreating((c) => !c)} />
          </Stack>
          {creating ? (
            <Stack direction="vertical" gap={1}>
              <TextInput label="새 파일 이름" isLabelHidden size="sm" placeholder="예: shop/cart" value={newName} onChange={setNewName} onKeyDown={(e) => { if (e.key === 'Enter' && newName.trim()) { e.preventDefault(); void create(); } }} />
              <Button label="만들기" size="sm" variant="secondary" isDisabled={!newName.trim()} onClick={() => void create()} />
            </Stack>
          ) : null}
          {failedFiles.size ? <CheckboxInput label="실패만 보기" size="sm" value={failedOnly} onChange={setFailedOnly} /> : null}
          {files.length ? (
            <List aria-label="테스트 파일" density="compact">{shownFiles.flatMap((f) => [fileRow(f), ...(open?.file === f ? shownTests.map(testRow) : [])])}</List>
          ) : <Text type="supporting" color="secondary">아직 테스트 파일이 없어요</Text>}
        </Stack>
      </StackItem>
      <StackItem size="fill" style={styles.editorColumn}>
        {open ? (
          <Stack direction="vertical" gap={1} height="100%">
            {/* 파일 이름·저장·실행을 한 줄에. 가끔 쓰는 것(단계별 실행, 이름 바꾸기)은 '실행 옵션' 안에 */}
            <Stack as="section" aria-label="파일과 실행" direction="horizontal" gap={2} padding={1} style={styles.row}>
              <StackItem size="fill"><Text type="supporting" maxLines={1}>{open.file}{dirty ? ' ● 저장 안 됨' : ''}</Text></StackItem>
              {onMap ? <Button label="화면 흐름에서 보기" size="sm" variant="ghost" onClick={() => onShowOnMap!(onMap.graphId, onMap.screen)} /> : null}
              <Button label="저장" size="sm" variant="secondary" isDisabled={!dirty} onClick={() => void save()} />
              {api.testRun ? (running
                ? <Button label="중지" size="sm" variant="destructive" onClick={() => void run.stop()} />
                : <Button label={pick ? '고른 테스트 실행' : '모두 실행'} size="sm" variant="primary" isDisabled={!deviceId} onClick={() => void startRun(pick ? [pick] : undefined)} />) : null}
              <DropdownMenu button={{ label: '실행 옵션', size: 'sm', variant: 'ghost', isIconOnly: true, icon: <Icon icon={EllipsisHorizontalIcon} size="sm" />, tooltip: '실행 옵션' }} hasChevron={false} alignment="end">
                {api.testRun ? <DropdownMenuCheckboxItem label="한 단계씩" description="단계마다 앞에서 멈춰요" value={stepMode} onChange={setStepMode} isDisabled={running} /> : null}
                {api.testRun ? <DropdownMenuCheckboxItem label="실패에서 멈춤" description="실패한 화면을 바로 볼 수 있어요" value={pauseOnFailure} onChange={setPauseOnFailure} isDisabled={running} /> : null}
                <DropdownMenuItem label="이름 바꾸기" onClick={() => setRenaming(true)} />
              </DropdownMenu>
            </Stack>
            {api.testRun && !deviceId ? <Text type="supporting" color="secondary">위에서 기기를 고르면 실행할 수 있어요</Text> : null}
            {api.testRun && stepMode && !running ? <Text type="supporting" color="secondary">한 단계씩 실행해요. 단계마다 앞에서 멈춰요</Text> : null}
            {renaming ? (
              <Stack direction="horizontal" gap={1} padding={1}>
                <StackItem size="fill"><TextInput label="새 이름" isLabelHidden size="sm" placeholder="새 이름" value={renameTo} onChange={setRenameTo} /></StackItem>
                <Button label="이름 바꾸기" size="sm" variant="secondary" onClick={() => void rename()} />
                <Button label="그만두기" size="sm" variant="ghost" onClick={() => setRenaming(false)} />
              </Stack>
            ) : null}
            {paused ? (
              <Banner role="status" aria-label="멈춤" status="warning" icon={<OutcomeIcon outcome="paused" />} title={pausedTitle(paused.reason)}
                description={<Stack direction="vertical" gap={1}><Text maxLines={3}>{pausedText(paused)}</Text><Text type="supporting" color="secondary">기기 화면과 화면 트리에서 멈춘 순간을 볼 수 있어요</Text></Stack>}
                endContent={<Stack direction="horizontal" gap={1}>
                  <Button label="다음 단계" size="sm" variant="secondary" onClick={() => void run.resume('step')} />
                  <Button label="계속" size="sm" variant="primary" onClick={() => void run.resume('continue')} />
                </Stack>} />
            ) : null}
            <StackItem size="fill">
              <Suspense fallback={<Text type="supporting" color="secondary">편집기를 불러오고 있어요</Text>}>
                <CodeEditor path={open.file} value={open.text} onChange={(text) => setOpen((o) => (o ? { ...o, text } : o))} onSave={() => void save()} onRun={runFromKeys} marks={marks} reveal={reveal} />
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
