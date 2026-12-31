// 코드로 내보내기(studio 06): 끝난 세션을 *.sinclair.ts 로. 자연어(act + assert — 녹화 캐시에 저장하면 첫 실행부터 모델 없이 재생)
// 또는 결정적(녹화 액션을 그 화면에서 하나로 정해진 locator 로). 미리보기·복사·파일 저장(메인의 저장 대화상자).
import { useEffect, useMemo, useState } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import type { DropdownMenuOption } from '@astryxdesign/core/DropdownMenu';
import { MoreMenu } from '@astryxdesign/core/MoreMenu';
import { CodeBlock } from '@astryxdesign/core/CodeBlock';
import { Text } from '@astryxdesign/core/Text';
import type { StudioApi } from '../../shared/studio-ipc.ts';
import { exportTest } from '../../shared/export.ts';
import { OutcomeIcon } from './activity.tsx';
import { ProblemBanner, type Problem } from './problem.tsx';
import type { SessionRecord } from './SessionPanel.tsx';

/** 서버의 판단 */
const VERDICT: Record<string, string> = { verified: '통과', blocked: '막힘', incomplete: '아직 판단 전' };
const defaultName = (goal: string): string => (goal.length > 60 ? `${goal.slice(0, 60)}…` : goal) || '스튜디오 세션';

/** 테스트 이름 → 파일 이름(경로 구분자·특수문자는 _, 비면 studio-test) */
export const testFileName = (name: string): string => name.trim().replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 80) || 'studio-test';

export function ExportPanel({ api, record, appId, deviceId, deviceLabel, onOpenSettings, onOpenTest }: { /** 테스트 탭에서 그 파일 열기 */ onOpenTest?: ((file: string) => void) | undefined; api: StudioApi; onOpenSettings?: (() => void) | undefined; record: SessionRecord; appId?: string; deviceId?: string; deviceLabel?: string }) {
  const [style, setStyle] = useState<'natural' | 'deterministic'>('natural');
  const [name, setName] = useState(() => defaultName(record.goal));
  // control-plane 주소는 Studio 설정(툴바 '설정')에서
  const [controlPlane, setControlPlane] = useState('');
  useEffect(() => { void Promise.resolve().then(() => api.getSettings()).then((s) => setControlPlane(s.controlPlane), () => {}); }, [api]);
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState<Problem>();
  const [codeOpen, setCodeOpen] = useState(false);
  /** 테스트로 저장한 파일. 이름이나 방식을 바꾸면 지운다 */
  const [savedFile, setSavedFile] = useState('');
  // 앱: 툴바에서 고른 앱, 없으면 세션이 시작된 화면의 앱
  const app = record.result?.from?.app || appId || record.result?.startApp || '';
  const code = useMemo(() => exportTest(record, { style, testName: name.trim() || '스튜디오 세션', ...(app ? { appId: app } : {}) }), [record, style, name, app]);
  const recording = record.result?.recording;
  const canRecord = style === 'natural' && !!recording;
  // 녹화 키의 앱: 러너와 같은 값이어야 재생된다 — 러너는 act 시작 화면의 트리에서 앱을 알아낸다(appPackageOf, 모르면 빈 값). 세션의 startApp 이 같은 값이다.
  // 툴바 앱 id 를 쓰면 iOS(트리에 패키지 없음)에서 키가 어긋났다
  const recordingApp = record.result?.startApp ?? '';
  // Cycle 로 실행(studio-console 04): 등록한 Cycle 과 그 상태(끝날 때까지 3초마다)
  const [cycle, setCycle] = useState<{ cycleId: string; consoleUrl: string }>();
  const [cycleState, setCycleState] = useState<{ state: string; verdict: string; runState?: string }>();
  useEffect(() => {
    if (!cycle) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async (): Promise<void> => {
      try {
        const s = await api.cycleStatus(cycle.cycleId);
        if (!alive) return;
        setCycleState(s);
        if (s.state !== 'finished') timer = setTimeout(() => void poll(), 3_000);
      } catch (err) { if (alive) setProblem({ title: '서버의 실행 상태를 읽지 못했어요', error: err }); }
    };
    void poll();
    return () => { alive = false; clearTimeout(timer); };
  }, [api, cycle]);
  const cycleText = (s: { state: string; verdict: string; runState?: string }): string =>
    s.state === 'finished' ? `끝났어요 · ${VERDICT[s.verdict] ?? s.verdict}` : s.runState === 'queued' ? '차례를 기다리고 있어요. 이 기기가 연결된 실행기가 가져가면 시작해요' : '실행하고 있어요';

  const run = async (label: string, f: () => Promise<string>): Promise<void> => {
    setProblem(undefined); setStatus(''); setSavedFile('');
    try { setStatus(await f()); } catch (err) { setProblem({ title: `${label} 못했어요`, error: err }); }
  };

  const saveToTests = (): Promise<void> => run('저장하지', async () => {
    const file = `${testFileName(name)}.sinclair.ts`;
    await api.tests!.create(file, code);
    setSavedFile(file);
    return `테스트로 저장했어요: ${file}`;
  });
  const saveToFile = (): Promise<void> => run('저장하지', async () => { const p = await api.saveTestFile(name.trim() || 'studio-test', code); return p ? `저장했어요: ${p}` : ''; });
  const copyCode = (): Promise<void> => run('복사하지', async () => { await navigator.clipboard.writeText(code); return '코드를 복사했어요'; });
  const saveRecording = (): Promise<void> => run('녹화로 저장하지', async () => {
    const cp = controlPlane || (await api.getSettings()).controlPlane; // 설정을 아직 못 읽었으면 지금
    if (!cp) throw new Error('설정(control-plane)이 없음');
    await api.saveRecording({ controlPlane: cp, testId: name.trim() || '스튜디오 세션', goal: record.goal, app: recordingApp, recording: recording! });
    // 이번 실행의 값(화면에서 읽은 코드·날짜)을 입력한 세션은 그 앞까지만 저장된다 — 그 뒤는 실행 때 모델이 지금 화면에서 값을 얻는다(recording-cache 08)
    return recording!.gap ? `앞 ${recording!.gap.at}단계만 녹화로 저장했어요. ${recording!.gap.reason === 'visual-target' ? '다음 단계는 그림을 보고 찾아야 해서' : '다음 단계에는 실행할 때마다 바뀌는 값이 들어가서'} 그때부터는 AI가 이어서 해요` : '녹화로 저장했어요. 이 테스트는 첫 실행부터 AI 없이 재생돼요';
  });
  const runOnServer = (): Promise<void> => run('서버에서 실행하지', async () => {
    const testName = name.trim() || '스튜디오 세션';
    // 자연어: 녹화를 먼저 저장해 첫 실행부터 모델 없이 재생되게
    if (style === 'natural' && recording) {
      const cp = controlPlane || (await api.getSettings()).controlPlane;
      await api.saveRecording({ controlPlane: cp, testId: testName, goal: record.goal, app: recordingApp, recording });
    }
    const r = await api.runAsCycle({ deviceId: deviceId!, deviceLabel: deviceLabel ?? deviceId!, testName, code });
    setCycleState(undefined);
    setCycle({ cycleId: r.cycleId, consoleUrl: r.consoleUrl });
    return `서버에 올렸어요: ${r.cycleId} · ${r.file}`;
  });
  // 가장 자주 하는 '테스트로 저장' 만 앞에, 나머지는 '다른 방법' 안에
  const items: DropdownMenuOption[] = [
    { label: codeOpen ? '코드 닫기' : '코드 보기', onClick: () => setCodeOpen((o) => !o) },
    { label: '코드 복사', onClick: () => void copyCode() },
    ...(api.tests ? [{ label: '다른 곳에 파일로 저장', onClick: () => void saveToFile() }] : []),
    { type: 'divider' },
    { label: '녹화로 저장', description: canRecord ? '다음부터 AI 없이 재생해요' : style === 'natural' ? '가려지거나 비슷한 것이 여럿인 요소가 있어 저장할 수 없어요' : 'AI 문장 방식에서만 쓸 수 있어요', isDisabled: !canRecord, onClick: () => void saveRecording() },
    { label: '서버에서 실행', description: '테스트 서버에 올려 이 기기로 돌려요', isDisabled: !deviceId, onClick: () => void runOnServer() },
  ];

  return (
    <Stack as="section" aria-label="코드로 내보내기" direction="vertical" gap={2}>
      <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
        <StackItem size="fill"><TextInput label="테스트 이름" isLabelHidden size="sm" width="100%" placeholder="테스트 이름" value={name} onChange={(v) => { setName(v); setSavedFile(''); }} /></StackItem>
        {api.tests ? <Button label="테스트로 저장" size="sm" variant="primary" style={{ flexShrink: 0 }} onClick={() => void saveToTests()} /> : <Button label="파일로 저장" size="sm" variant="primary" style={{ flexShrink: 0 }} onClick={() => void saveToFile()} />}
        <MoreMenu label="다른 방법" size="sm" items={items} alignment="end" />
      </Stack>
      {record.result?.startHome && !record.result.from ? <Text type="supporting" color="secondary">홈 화면에서 시작한 세션이에요. 저장한 테스트는 홈 화면의 첫 페이지에서 시작해요. 다른 페이지나 앱 목록에서 시작했다면 어긋날 수 있어요</Text>
        : !record.result?.freshStart ? <Text type="supporting" color="secondary">이 세션은 앱의 처음 화면에서 시작하지 않았어요. 저장한 테스트는 처음 화면에서 시작하니 어긋날 수 있어요. ‘앱 처음부터 시작’을 켜고 다시 실행하면 맞아요</Text> : null}
      {status ? (
        <Stack as="output" direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
          <OutcomeIcon outcome="ok" /><Text type="supporting">{status}</Text>
          {savedFile && onOpenTest ? <Button label="테스트 탭에서 열기" size="sm" variant="ghost" onClick={() => onOpenTest(savedFile)} /> : null}
        </Stack>
      ) : null}
      {cycle ? (
        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
          {cycleState ? <Text type="supporting" color="secondary" maxLines={1}>{cycleText(cycleState)}</Text> : null}
          <Button label="웹 콘솔에서 보기" size="sm" variant="ghost" onClick={() => void run('웹 콘솔을 열지', async () => { await api.openConsole(cycle.consoleUrl); return '웹 콘솔을 열었어요'; })} />
        </Stack>
      ) : null}
      {problem ? <ProblemBanner problem={problem} onOpenSettings={onOpenSettings} onDismiss={() => setProblem(undefined)} /> : null}
      {codeOpen ? (
        <Stack as="section" aria-label="내보낼 코드" direction="vertical" gap={2}>
          <SegmentedControl label="코드 방식" value={style} onChange={(v) => { setStyle(v as 'natural' | 'deterministic'); setSavedFile(''); }} size="sm">
            <SegmentedControlItem label="AI 문장" value="natural" />
            <SegmentedControlItem label="고정 코드" value="deterministic" />
          </SegmentedControl>
          <Text type="supporting" color="secondary">{style === 'natural' ? '목표 문장을 AI가 그때그때 해내요. 화면이 조금 바뀌어도 돼요' : '누른 요소를 코드로 적어 AI 없이 똑같이 해요'}</Text>
          <CodeBlock code={code} language="ts" size="sm" hasCopyButton={false} hasLineNumbers />
        </Stack>
      ) : null}
    </Stack>
  );
}
