// 맨 윗줄(studio 02): 이름과 탭, 오른쪽에 기기 선택, 앱 id(현재 앱으로 채우기), 설정. 기기 연결은 문제가 있을 때만 말로 보인다. AppShell 의 topNav 슬롯에 놓는다.
// 기기 시리얼은 화면에 원시로 보이지 않게 끝 4자리만(Console 과 같은 규칙).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { TopNav, TopNavHeading } from '@astryxdesign/core/TopNav';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { CodeBlock } from '@astryxdesign/core/CodeBlock';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Text } from '@astryxdesign/core/Text';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { ArrowPathIcon, Cog6ToothIcon, ViewfinderCircleIcon } from '@heroicons/react/24/outline';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import type { StudioSettings } from '../../shared/settings.ts';
import type { AgentStatus, ConnectionInfo, StudioApi, StudioDevice } from '../../shared/studio-ipc.ts';
import type { UpdateStatus } from '../../shared/update.ts';
import { explain, ProblemBanner } from './problem.tsx';

const mb = (n: number): string => `${(n / 1024 / 1024).toFixed(1)} MB`;
/** 설정 대화상자의 업데이트 한 줄(studio-update 03) */
export function updateLine(u: UpdateStatus): string {
  switch (u.state) {
    case 'idle': return u.note ? `최신인지 확인하지 못했어요: ${u.note}` : u.checkedAt ? `최신 버전이에요 · ${new Date(u.checkedAt).toTimeString().slice(0, 5)} 확인` : '';
    case 'checking': return '업데이트를 확인하고 있어요';
    case 'available': return `새 버전 ${u.version} (${mb(u.size)})`;
    case 'downloading': return `${u.version} 받고 있어요 ${Math.floor((u.received / u.size) * 100)}%`;
    case 'installing': return `${u.version}(으)로 바꾸고 다시 시작해요`;
    case 'error': return `업데이트하지 못했어요: ${u.error}`;
    case 'unsupported': return `자동 업데이트를 쓸 수 없어요: ${u.reason}`;
  }
}

/** 설정의 AI 연결: 됐는지, 안 됐으면 까닭과 하는 방법. 키는 이 화면에서 받지 않는다(파일에만 둔다) */
function AgentSection({ status, onCheck }: { status: AgentStatus | undefined; onCheck(): void }) {
  return (
    <Stack as="section" aria-label="AI 연결" direction="vertical" gap={2}>
      <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
        <StatusDot variant={!status ? 'neutral' : status.ready ? 'success' : 'warning'} label="AI 연결 상태" isPulsing={!status} />
        <StackItem size="fill"><Text>{!status ? 'AI 연결을 확인하고 있어요' : status.ready ? `AI가 연결됐어요${status.model ? ` · ${status.model}` : ''}` : 'AI가 연결되지 않았어요'}</Text></StackItem>
        {status && !status.ready ? <Button label="다시 확인" size="sm" variant="ghost" onClick={onCheck} /> : null}
      </Stack>
      {status && !status.ready ? (
        <>
          <Text type="supporting" color="secondary">{explain(status.reason ?? '').why}</Text>
          <Text type="supporting">1. 이 컴퓨터의 ~/.config/sinclair/env 파일을 열어 아래 한 줄을 넣어 주세요. 파일이 없으면 새로 만들어요</Text>
          <CodeBlock code="ANTHROPIC_API_KEY=여기에 키" language="bash" hasLanguageLabel={false} size="sm" />
          <Text type="supporting">2. 스튜디오를 껐다가 다시 켜 주세요</Text>
        </>
      ) : null}
    </Stack>
  );
}

const MODE: Record<ConnectionInfo['mode'], string> = { daemon: '실행기로 연결됨', own: '직접 연결됨', none: '기기 연결 없음' };
const STATE: Record<string, string> = { device: '연결됨', connecting: '연결하고 있어요', unauthorized: '기기에서 USB 디버깅을 허용해 주세요', offline: '연결이 끊겼어요' };
/** 폰을 이 머신의 다른 프로그램(adb server 등)이 쥐고 있다: 케이블이나 폰이 아니라 그 프로그램을 봐야 한다 */
const stateText = (d: StudioDevice): string => (d.state === 'offline' && d.stateDetail?.includes('다른 프로그램') ? '다른 프로그램이 폰을 쓰고 있어요' : STATE[d.state] ?? d.state);
/** 쓸 수 없는 기기가 있는 동안 목록을 다시 읽는 간격과 횟수(약 1분). 허용하지 않거나 끊긴 채 두면 그만 본다 */
const SETTLE_POLL_MS = 2_000;
const SETTLE_POLLS = 30;
export const maskSerial = (id: string): string => `…${id.slice(-4)}`;
/** 기기는 모델·끝 4자리, 웹 기기(studio-web)는 시리얼이 아니라 `Chromium <버전>` */
export const deviceLabel = (d: StudioDevice): string => (d.platform === 'web' ? `${d.model} ${d.osVersion}`.trim() : `${d.model} (${maskSerial(d.id)})`);

/** Console 의 열기 요청(studio-console 06): 그 기기를 고르고 앱 id 를 채운다. nonce 가 바뀔 때마다 */
export interface SelectRequest { deviceId: string; app?: string; nonce: number }

export function Toolbar({ api, tabs, onDeviceChange, onAppChange, selectRequest, settingsRequest = 0 }: { /** 알림의 '설정 열기'. 바뀔 때마다 설정 창을 연다 */ settingsRequest?: number; /** 이름 옆에 놓는 탭 */ tabs?: ReactNode; api: StudioApi; onDeviceChange: (id: string, label?: string, platform?: StudioDevice['platform']) => void; onAppChange: (app: string) => void; selectRequest?: SelectRequest }) {
  const [conn, setConn] = useState<ConnectionInfo>();
  const [devices, setDevices] = useState<StudioDevice[]>([]);
  const [device, setDevice] = useState('');
  const [app, setApp] = useState('');
  const [problem, setProblem] = useState('');
  /** 버튼 바로 옆 상태(사유·결과). 툴바 끝은 눈에 잘 띄지 않아 누른 버튼 옆에 보인다 */
  const [note, setNote] = useState('');
  // 설정(studio-console 03): control-plane 주소·테스트 폴더 — 메인 프로세스가 저장한다
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState<StudioSettings>({ controlPlane: '', testsDir: '' });
  const [settingsProblem, setSettingsProblem] = useState('');
  // 자동 업데이트(studio-update 03): 메인이 주기적으로 확인하고 상태를 밀어 보낸다. 설치는 사람이 누른다
  const [update, setUpdate] = useState<UpdateStatus>();
  useEffect(() => {
    void api.getUpdateStatus?.().then(setUpdate, () => {});
    return api.onUpdateStatus?.(setUpdate);
  }, [api]);
  const checkUpdate = async (): Promise<void> => { try { setUpdate(await api.checkUpdate!()); } catch (err) { setNote(`업데이트를 확인하지 못했어요: ${err instanceof Error ? err.message : String(err)}`); } };
  const installUpdate = async (): Promise<void> => { try { setUpdate(await api.installUpdate!()); } catch (err) { setNote(`업데이트하지 못했어요: ${err instanceof Error ? err.message : String(err)}`); } };
  const openSettings = async (): Promise<void> => {
    setSettingsProblem('');
    checkAgent();
    try { setDraft(await api.getSettings()); } catch (err) { setSettingsProblem(err instanceof Error ? err.message : String(err)); }
    setSettingsOpen(true);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (settingsRequest) void openSettings(); }, [settingsRequest]);
  /** AI 연결(S6). 설정 창을 열 때와 '다시 확인' 때 본다 */
  const [agent, setAgent] = useState<AgentStatus>();
  const checkAgent = (): void => { setAgent(undefined); void Promise.resolve().then(() => api.agentStatus()).then(setAgent, (err: unknown) => setAgent({ ready: false, reason: err instanceof Error ? err.message : String(err) })); };
  const saveSettings = async (): Promise<void> => {
    try { setDraft(await api.setSettings({ controlPlane: draft.controlPlane.trim(), testsDir: draft.testsDir.trim() })); setSettingsOpen(false); setNote('설정을 저장했어요'); }
    catch (err) { setSettingsProblem(err instanceof Error ? err.message : String(err)); }
  };

  /** 연결이 정해지기를 기다리며 다시 읽은 횟수 */
  const settling = useRef(0);
  /** manual: 새로 고침 버튼(결과를 버튼 옆에). 처음 불러올 때는 조용히 */
  const load = async (manual = false): Promise<void> => {
    if (manual) settling.current = 0;
    try {
      const [c, list] = await Promise.all([api.connection(), api.listDevices()]);
      setConn(c);
      setDevices(list);
      setProblem('');
      if (manual) setNote(list.length ? `기기 ${list.length}대를 찾았어요` : '연결된 기기를 찾지 못했어요');
      // 고른 기기가 없거나 사라졌으면 첫 쓸 수 있는 기기
      setDevice((cur) => {
        const keep = list.some((d) => d.id === cur) ? cur : list.find((d) => d.state === 'device')?.id ?? '';
        const d = list.find((x) => x.id === keep);
        if (keep !== cur) onDeviceChange(keep, d ? deviceLabel(d) : undefined, d?.platform);
        return keep;
      });
    } catch (err) { const m = err instanceof Error ? err.message : String(err); setProblem(m); setNote(`새로 고치지 못했어요: ${explain(m).why}`); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [api]);
  // 켠 직후의 '연결하고 있어요', 폰에서 막 허용한 것, 끊겼다 돌아온 폰이 새로 고침 없이 바뀌게 한다
  useEffect(() => {
    if (devices.every((d) => d.state === 'device')) { settling.current = 0; return; }
    if (settling.current >= SETTLE_POLLS) return;
    const timer = setTimeout(() => { settling.current++; void load(); }, SETTLE_POLL_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [devices]);

  useEffect(() => {
    if (!selectRequest) return;
    let alive = true;
    void (async () => {
      try {
        const list = await api.listDevices(); // 요청의 기기가 목록에 막 들어왔을 수 있다
        if (!alive) return;
        setDevices(list);
        const d = list.find((x) => x.id === selectRequest.deviceId);
        if (!d) { setNote(`웹 콘솔이 고른 기기 …${selectRequest.deviceId.slice(-4)} 가 연결돼 있지 않아요`); return; }
        if (!selectRequest.app) clearAppIfPlatformChanged(device, d, list);
        setDevice(d.id);
        onDeviceChange(d.id, deviceLabel(d), d.platform);
        if (selectRequest.app) { setApp(selectRequest.app); onAppChange(selectRequest.app); }
        setNote(`웹 콘솔에서 열었어요 · ${deviceLabel(d)}`);
      } catch (err) { if (alive) setNote(`웹 콘솔의 요청을 열지 못했어요: ${err instanceof Error ? err.message : String(err)}`); }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectRequest?.nonce]);

  const changeApp = (v: string): void => { setApp(v); onAppChange(v); };
  /** 앱 id 는 플랫폼마다 다르다(iOS 번들 id ≠ Android 패키지): 플랫폼이 다른 기기로 바꾸면 비운다 */
  const clearAppIfPlatformChanged = (fromId: string, to: StudioDevice | undefined, list: StudioDevice[]): void => {
    const from = list.find((x) => x.id === fromId);
    if (!app || !from?.platform || !to?.platform || from.platform === to.platform) return;
    changeApp('');
    setNote(`${from.platform}에서 ${to.platform}(으)로 바뀌어 앱 id를 비웠어요`);
  };
  const pickDevice = (id: string): void => { const d = devices.find((x) => x.id === id); clearAppIfPlatformChanged(device, d, devices); setDevice(id); onDeviceChange(id, d ? deviceLabel(d) : undefined, d?.platform); };
  /** 웹 기기면 '앱' 은 시작 URL(studio-web): 세션의 처음부터·내보내기의 app.restart 가 그 주소로 */
  const isWeb = devices.find((d) => d.id === device)?.platform === 'web';
  const fillForeground = async (): Promise<void> => {
    if (!device) return;
    setNote('지금 앱을 확인하고 있어요');
    try {
      const a = await api.foregroundApp(device);
      if (a) { changeApp(a); setNote(`${isWeb ? '현재 페이지' : '현재 앱'}: ${a}`); }
      else setNote(isWeb ? '빈 탭이에요. 기기 화면 위의 주소 칸으로 페이지를 먼저 열어 주세요' : '지금 앱을 알 수 없어요. 홈 화면이면 앱을 먼저 열어 주세요. 앱 id를 직접 넣어도 돼요');
    } catch (err) { setNote(`지금 앱을 확인하지 못했어요: ${explain(err).why}`); }
  };

  return (
    <TopNav
      label="Studio 툴바"
      heading={<TopNavHeading heading="Sinclair Studio" />}
      startContent={tabs}
      endContent={
        <Stack direction="horizontal" gap={2} vAlign="center">
          <Stack as="output" aria-label="툴바 상태" role="status"><Text type="supporting" color="secondary" maxLines={1} hasTruncateTooltip>{note}</Text></Stack>
          {update?.state === 'available' ? <Button label={`업데이트 ${update.version}`} size="sm" variant="primary" onClick={() => void installUpdate()} /> : null}
          {update && (update.state === 'downloading' || update.state === 'installing' || (update.state === 'error' && update.version)) ? <Stack as="output" aria-label="업데이트 상태" role="status"><Text type="supporting" color="secondary" maxLines={1}>{updateLine(update)}</Text></Stack> : null}
          {update?.state === 'error' && update.version ? <Button label="다시 시도" size="sm" variant="ghost" onClick={() => void checkUpdate()} /> : null}
          {conn?.mode === 'none' || problem ? <Text type="supporting" color="secondary" maxLines={1} hasTruncateTooltip>{problem || [MODE.none, conn?.detail].filter(Boolean).join(' · ')}</Text> : null}
          <Selector
            label="기기" isLabelHidden size="sm" variant="secondary" placeholder={devices.length ? '기기 선택' : '기기 없음'}
            options={devices.map((d) => ({ value: d.id, label: deviceLabel(d), description: stateText(d), disabled: d.state !== 'device' }))}
            value={device} onChange={(v) => { if (v) pickDevice(v); }}
            isDisabled={devices.length === 0}
          />
          <TextInput label={isWeb ? '시작 주소' : '앱 id'} isLabelHidden size="sm" width={176} placeholder={isWeb ? 'https://…' : 'com.example.app'} value={app} onChange={(v) => changeApp(v)} />
          <IconButton label="현재 앱" tooltip={isWeb ? '지금 페이지로 채우기' : '지금 앱으로 채우기'} size="sm" variant="secondary" icon={<Icon icon={ViewfinderCircleIcon} size="sm" />} isDisabled={!device} onClick={() => void fillForeground()} />
          <IconButton label="새로 고침" tooltip={`기기 다시 찾기${conn ? ` · ${MODE[conn.mode]}` : ''}`} size="sm" variant="ghost" icon={<Icon icon={ArrowPathIcon} size="sm" />} onClick={() => void load(true)} />
          <IconButton label="설정" tooltip="설정" size="sm" variant="ghost" icon={<Icon icon={Cog6ToothIcon} size="sm" />} onClick={() => void openSettings()} />
          <Dialog isOpen={settingsOpen} onOpenChange={setSettingsOpen} width={520} aria-label="Studio 설정">
            <DialogHeader title="설정" onOpenChange={setSettingsOpen} />
            <Stack direction="vertical" gap={3} style={{ padding: 'var(--spacing-4)' }}>
              <TextInput label="테스트 서버 주소" size="sm" description="녹화를 모아 두고, 여러 기기에서 테스트를 돌리는 서버예요" value={draft.controlPlane} onChange={(v) => setDraft((d) => ({ ...d, controlPlane: v }))} />
              <TextInput label="테스트 폴더" size="sm" description="테스트 파일을 두는 폴더예요. 서버에서 실행할 때도 이 폴더를 써요" value={draft.testsDir} onChange={(v) => setDraft((d) => ({ ...d, testsDir: v }))} />
              {settingsProblem ? <ProblemBanner problem={{ title: '설정을 저장하지 못했어요', error: settingsProblem }} /> : null}
              <AgentSection status={agent} onCheck={checkAgent} />
              <Button label="설정 저장" size="sm" variant="primary" onClick={() => void saveSettings()} />
              {update ? (
                <Stack direction="horizontal" gap={2} aria-label="Studio 버전">
                  <Text type="supporting">버전 {update.current}</Text>
                  <Text type="supporting" color="secondary" maxLines={2}>{updateLine(update)}</Text>
                  {update.state !== 'unsupported' ? <Button label="업데이트 확인" size="sm" variant="ghost" isDisabled={update.state === 'checking' || update.state === 'downloading' || update.state === 'installing'} onClick={() => void checkUpdate()} /> : null}
                </Stack>
              ) : null}
            </Stack>
          </Dialog>
        </Stack>
      }
    />
  );
}
