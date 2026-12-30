// 코드로 내보내기(studio 06): 끝난 세션을 *.sinclair.ts 로. 자연어(act + assert — 녹화 캐시에 저장하면 첫 실행부터 모델 없이 재생)
// 또는 결정적(녹화 액션을 그 화면에서 하나로 정해진 locator 로). 미리보기·복사·파일 저장(메인의 저장 대화상자).
import { useEffect, useMemo, useState } from 'react';
import { Stack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { CodeBlock } from '@astryxdesign/core/CodeBlock';
import { Text } from '@astryxdesign/core/Text';
import type { StudioApi } from '../../shared/studio-ipc.ts';
import { exportTest } from '../../shared/export.ts';
import type { SessionRecord } from './SessionPanel.tsx';

const defaultName = (goal: string): string => (goal.length > 60 ? `${goal.slice(0, 60)}…` : goal) || 'Studio 세션';

/** 테스트 이름 → 파일 이름(경로 구분자·특수문자는 _, 비면 studio-test) */
export const testFileName = (name: string): string => name.trim().replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 80) || 'studio-test';

export function ExportPanel({ api, record, appId, deviceId, deviceLabel }: { api: StudioApi; record: SessionRecord; appId?: string; deviceId?: string; deviceLabel?: string }) {
  const [style, setStyle] = useState<'natural' | 'deterministic'>('natural');
  const [name, setName] = useState(() => defaultName(record.goal));
  // control-plane 주소는 Studio 설정(툴바 '설정')에서
  const [controlPlane, setControlPlane] = useState('');
  useEffect(() => { void Promise.resolve().then(() => api.getSettings()).then((s) => setControlPlane(s.controlPlane), () => {}); }, [api]);
  const [status, setStatus] = useState('');
  // 앱: 툴바에서 고른 앱, 없으면 세션이 시작된 화면의 앱
  const app = record.result?.from?.app || appId || record.result?.startApp || '';
  const code = useMemo(() => exportTest(record, { style, testName: name.trim() || 'Studio 세션', ...(app ? { appId: app } : {}) }), [record, style, name, app]);
  const recording = record.result?.recording;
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
      } catch (err) { if (alive) setStatus(`Cycle 상태를 읽지 못함: ${err instanceof Error ? err.message : String(err)}`); }
    };
    void poll();
    return () => { alive = false; clearTimeout(timer); };
  }, [api, cycle]);
  const cycleText = (s: { state: string; verdict: string; runState?: string }): string =>
    s.state === 'finished' ? `끝 · ${s.verdict}` : s.runState === 'queued' ? '대기 중 — 이 기기의 데몬이 가져가기를 기다림' : '실행 중';

  const run = async (label: string, f: () => Promise<string>): Promise<void> => {
    try { setStatus(await f()); } catch (err) { setStatus(`${label} 실패: ${err instanceof Error ? err.message : String(err)}`); }
  };

  return (
    <Stack as="section" aria-label="코드로 내보내기" direction="vertical" gap={2}>
      <Stack direction="horizontal" gap={2}>
        <SegmentedControl label="내보내기 방식" value={style} onChange={(v) => setStyle(v as 'natural' | 'deterministic')} size="sm">
          <SegmentedControlItem label="자연어" value="natural" />
          <SegmentedControlItem label="결정적" value="deterministic" />
        </SegmentedControl>
        <TextInput label="테스트 이름" isLabelHidden size="sm" placeholder="테스트 이름" value={name} onChange={(v) => setName(v)} />
      </Stack>
      <Stack as="section" aria-label="내보낼 코드" direction="vertical">
        <CodeBlock code={code} language="ts" size="sm" hasCopyButton={false} hasLineNumbers />
      </Stack>
      <Stack direction="horizontal" gap={2}>
        <Button label="복사" size="sm" variant="secondary" onClick={() => void run('복사', async () => { await navigator.clipboard.writeText(code); return '클립보드에 복사함'; })} />
        <Button label="파일로 저장" size="sm" variant="secondary" onClick={() => void run('저장', async () => { const p = await api.saveTestFile(name.trim() || 'studio-test', code); return p ? `저장함: ${p}` : '저장 취소'; })} />
        {api.tests ? <Button label="테스트 폴더에 저장" size="sm" variant="secondary" onClick={() => void run('저장', async () => { const file = `${testFileName(name)}.sinclair.ts`; await api.tests!.create(file, code); return `테스트 폴더에 저장함: ${file} — 테스트 탭에서 열어 고치고 돌린다`; })} /> : null}
        {style === 'natural' && recording ? (
          <>
            <Button label="녹화 캐시에 저장" size="sm" variant="secondary" onClick={() => void run('녹화 저장', async () => {
              const cp = controlPlane || (await api.getSettings()).controlPlane; // 설정을 아직 못 읽었으면 지금
              if (!cp) throw new Error('control-plane 주소가 없음 — 툴바의 설정에서 넣으세요');
              await api.saveRecording({ controlPlane: cp, testId: name.trim() || 'Studio 세션', goal: record.goal, app: recordingApp, recording });
              // 이번 실행의 값(화면에서 읽은 코드·날짜)을 입력한 세션은 그 앞까지만 저장된다 — 그 뒤는 실행 때 모델이 지금 화면에서 값을 얻는다(recording-cache 08)
              return recording.gap ? `녹화 캐시에 앞 ${recording.gap.at}개 액션만 저장함 — ${recording.gap.reason === 'visual-target' ? '다음 대상이 트리에 없어 그림으로 찾아야 해서' : `다음 입력이 이번 실행의 값(${recording.gap.reason})이라`} 거기서부터는 실행 때 모델이 이어받는다` : '녹화 캐시에 저장함 — 이 테스트의 첫 실행부터 모델 없이 재생된다';
            })} />
          </>
        ) : null}
      </Stack>
      {!record.result?.freshStart ? <Text type="supporting" color="secondary">앱 처음 화면에서 시작하지 않은 세션 — 내보낸 테스트는 app.restart 로 앱 처음 화면에서 시작하므로 녹화 재생·locator 가 어긋날 수 있음. 세션 패널의 "앱 처음부터 시작" 으로 다시 돌리면 맞는다</Text> : null}
      <Stack direction="horizontal" gap={2}>
        <Button label="Cycle 로 실행" size="sm" variant="primary" isDisabled={!deviceId} onClick={() => void run('Cycle 로 실행', async () => {
          const testName = name.trim() || 'Studio 세션';
          // 자연어: 녹화를 먼저 저장해 첫 실행부터 모델 없이 재생되게
          if (style === 'natural' && recording) {
            const cp = controlPlane || (await api.getSettings()).controlPlane;
            await api.saveRecording({ controlPlane: cp, testId: testName, goal: record.goal, app: recordingApp, recording });
          }
          const r = await api.runAsCycle({ deviceId: deviceId!, deviceLabel: deviceLabel ?? deviceId!, testName, code });
          setCycleState(undefined);
          setCycle({ cycleId: r.cycleId, consoleUrl: r.consoleUrl });
          return `Cycle ${r.cycleId} 등록 — ${r.file}`;
        })} />
        {cycle ? <Button label="Console 에서 보기" size="sm" variant="secondary" onClick={() => void run('Console 열기', async () => { await api.openConsole(cycle.consoleUrl); return 'Console 을 열었음'; })} /> : null}
        {cycle && cycleState ? <Text type="supporting" color="secondary" maxLines={1}>{cycleText(cycleState)}</Text> : null}
      </Stack>
      {style === 'natural' && !recording ? <Text type="supporting" color="secondary">이 세션은 녹화가 없어(가림·애매한 대상) 녹화 캐시에 저장할 수 없음 — 첫 실행은 모델로 돈다</Text> : null}
      {status ? <Text type="supporting" color="secondary">{status}</Text> : null}
    </Stack>
  );
}
