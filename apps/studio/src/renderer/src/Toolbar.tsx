// 툴바(studio 02): 기기 연결 방식(데몬·직접·없음), 기기 선택, 앱 id(현재 앱으로 채우기). AppShell 의 topNav 슬롯에 놓는다.
// 기기 시리얼은 화면에 원시로 보이지 않게 끝 4자리만(Console 과 같은 규칙).
import { useEffect, useState } from 'react';
import { TopNav, TopNavHeading } from '@astryxdesign/core/TopNav';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import type { StudioSettings } from '../../shared/settings.ts';
import type { ConnectionInfo, StudioApi, StudioDevice } from '../../shared/studio-ipc.ts';
import type { UpdateStatus } from '../../shared/update.ts';

const mb = (n: number): string => `${(n / 1024 / 1024).toFixed(1)} MB`;
/** 설정 대화상자의 업데이트 한 줄(studio-update 03) */
export function updateLine(u: UpdateStatus): string {
  switch (u.state) {
    case 'idle': return u.note ? `최신 확인 못 함: ${u.note}` : u.checkedAt ? `최신 버전 · ${new Date(u.checkedAt).toLocaleTimeString('ko-KR', { hour12: false })} 확인` : '';
    case 'checking': return '업데이트 확인 중…';
    case 'available': return `새 버전 ${u.version} (${mb(u.size)})`;
    case 'downloading': return `${u.version} 받는 중 ${Math.floor((u.received / u.size) * 100)}%`;
    case 'installing': return `${u.version} 적용 — 다시 시작합니다`;
    case 'error': return `업데이트 실패: ${u.error}`;
    case 'unsupported': return `자동 업데이트 없음: ${u.reason}`;
  }
}

const MODE: Record<ConnectionInfo['mode'], string> = { daemon: '데몬', own: '직접', none: '연결 없음' };
const STATE: Record<string, string> = { device: '연결됨', unauthorized: 'USB 디버깅 미승인', offline: '오프라인' };
export const maskSerial = (id: string): string => `…${id.slice(-4)}`;
/** 기기는 모델·끝 4자리, 웹 기기(studio-web)는 시리얼이 아니라 `Chromium <버전>` */
export const deviceLabel = (d: StudioDevice): string => (d.platform === 'web' ? `${d.model} ${d.osVersion}`.trim() : `${d.model} (${maskSerial(d.id)})`);

/** Console 의 열기 요청(studio-console 06): 그 기기를 고르고 앱 id 를 채운다. nonce 가 바뀔 때마다 */
export interface SelectRequest { deviceId: string; app?: string; nonce: number }

export function Toolbar({ api, onDeviceChange, onAppChange, selectRequest }: { api: StudioApi; onDeviceChange: (id: string, label?: string) => void; onAppChange: (app: string) => void; selectRequest?: SelectRequest }) {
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
  const checkUpdate = async (): Promise<void> => { try { setUpdate(await api.checkUpdate!()); } catch (err) { setNote(`업데이트 확인 실패: ${err instanceof Error ? err.message : String(err)}`); } };
  const installUpdate = async (): Promise<void> => { try { setUpdate(await api.installUpdate!()); } catch (err) { setNote(`업데이트 실패: ${err instanceof Error ? err.message : String(err)}`); } };
  const openSettings = async (): Promise<void> => {
    setSettingsProblem('');
    try { setDraft(await api.getSettings()); } catch (err) { setSettingsProblem(err instanceof Error ? err.message : String(err)); }
    setSettingsOpen(true);
  };
  const saveSettings = async (): Promise<void> => {
    try { setDraft(await api.setSettings({ controlPlane: draft.controlPlane.trim(), testsDir: draft.testsDir.trim() })); setSettingsOpen(false); setNote('설정 저장함'); }
    catch (err) { setSettingsProblem(err instanceof Error ? err.message : String(err)); }
  };

  /** manual: 새로 고침 버튼(결과를 버튼 옆에). 처음 불러올 때는 조용히 */
  const load = async (manual = false): Promise<void> => {
    try {
      const [c, list] = await Promise.all([api.connection(), api.listDevices()]);
      setConn(c);
      setDevices(list);
      setProblem('');
      if (manual) setNote(`기기 ${list.length}대 · ${new Date().toLocaleTimeString('ko-KR', { hour12: false })} 새로 고침`);
      // 고른 기기가 없거나 사라졌으면 첫 쓸 수 있는 기기
      setDevice((cur) => {
        const keep = list.some((d) => d.id === cur) ? cur : list.find((d) => d.state === 'device')?.id ?? '';
        const d = list.find((x) => x.id === keep);
        if (keep !== cur) onDeviceChange(keep, d ? deviceLabel(d) : undefined);
        return keep;
      });
    } catch (err) { const m = err instanceof Error ? err.message : String(err); setProblem(m); setNote(`새로 고침 실패: ${m}`); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [api]);

  useEffect(() => {
    if (!selectRequest) return;
    let alive = true;
    void (async () => {
      try {
        const list = await api.listDevices(); // 요청의 기기가 목록에 막 들어왔을 수 있다
        if (!alive) return;
        setDevices(list);
        const d = list.find((x) => x.id === selectRequest.deviceId);
        if (!d) { setNote(`Console 의 요청 기기 …${selectRequest.deviceId.slice(-4)} 가 연결돼 있지 않음`); return; }
        if (!selectRequest.app) clearAppIfPlatformChanged(device, d, list);
        setDevice(d.id);
        onDeviceChange(d.id, deviceLabel(d));
        if (selectRequest.app) { setApp(selectRequest.app); onAppChange(selectRequest.app); }
        setNote(`Console 에서 열림 — ${deviceLabel(d)}`);
      } catch (err) { if (alive) setNote(`Console 요청을 열지 못함: ${err instanceof Error ? err.message : String(err)}`); }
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
    setNote(`기기 플랫폼이 바뀌어(${from.platform} → ${to.platform}) 앱 id 를 비움`);
  };
  const pickDevice = (id: string): void => { const d = devices.find((x) => x.id === id); clearAppIfPlatformChanged(device, d, devices); setDevice(id); onDeviceChange(id, d ? deviceLabel(d) : undefined); };
  /** 웹 기기면 '앱' 은 시작 URL(studio-web): 세션의 처음부터·내보내기의 app.restart 가 그 주소로 */
  const isWeb = devices.find((d) => d.id === device)?.platform === 'web';
  const fillForeground = async (): Promise<void> => {
    if (!device) return;
    setNote('현재 앱 확인 중…');
    try {
      const a = await api.foregroundApp(device);
      if (a) { changeApp(a); setNote(`${isWeb ? '현재 페이지' : '현재 앱'}: ${a}`); }
      else setNote(isWeb ? '빈 탭 — 기기 패널의 주소 칸으로 페이지를 먼저 연다' : '지금 화면의 앱을 알 수 없음(홈 화면이면 앱을 먼저 연다) — 앱 id 를 직접 넣어도 됨');
    } catch (err) { setNote(`현재 앱 실패: ${err instanceof Error ? err.message : String(err)}`); }
  };

  return (
    <TopNav
      label="Studio 툴바"
      heading={<TopNavHeading heading="Sinclair Studio" />}
      startContent={
        <Stack direction="horizontal" gap={2}>
          <Selector
            label="기기" isLabelHidden size="sm" variant="secondary" placeholder={devices.length ? '기기 선택' : '기기 없음'}
            options={devices.map((d) => ({ value: d.id, label: deviceLabel(d), description: STATE[d.state] ?? d.state, disabled: d.state !== 'device' }))}
            value={device} onChange={(v) => { if (v) pickDevice(v); }}
            isDisabled={devices.length === 0}
          />
          <TextInput label={isWeb ? '시작 URL' : '앱 id'} isLabelHidden size="sm" placeholder={isWeb ? 'https://…' : 'com.example.app'} value={app} onChange={(v) => changeApp(v)} />
          <Button label="현재 앱" size="sm" variant="secondary" isDisabled={!device} onClick={() => void fillForeground()} />
          <Button label="새로 고침" size="sm" variant="ghost" onClick={() => void load(true)} />
          <Button label="설정" size="sm" variant="ghost" onClick={() => void openSettings()} />
          <Dialog isOpen={settingsOpen} onOpenChange={setSettingsOpen} width={520} aria-label="Studio 설정">
            <DialogHeader title="설정" onOpenChange={setSettingsOpen} />
            <Stack direction="vertical" gap={3} style={{ padding: 'var(--spacing-4)' }}>
              <TextInput label="control-plane 주소" size="sm" value={draft.controlPlane} onChange={(v) => setDraft((d) => ({ ...d, controlPlane: v }))} />
              <TextInput label="테스트 폴더" size="sm" description="Cycle 로 실행할 때 내보낸 테스트를 두는 곳(같은 머신의 데몬이 읽는다)" value={draft.testsDir} onChange={(v) => setDraft((d) => ({ ...d, testsDir: v }))} />
              {settingsProblem ? <Text type="supporting" color="secondary">{settingsProblem}</Text> : null}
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
          <Stack as="output" aria-label="툴바 상태" role="status"><Text type="supporting" color="secondary" maxLines={1}>{note}</Text></Stack>
        </Stack>
      }
      endContent={
        <Stack direction="horizontal" gap={2}>
          {update?.state === 'available' ? <Button label={`업데이트 ${update.version}`} size="sm" variant="primary" onClick={() => void installUpdate()} /> : null}
          {update && (update.state === 'downloading' || update.state === 'installing' || (update.state === 'error' && update.version)) ? <Stack as="output" aria-label="업데이트 상태" role="status"><Text type="supporting" color="secondary" maxLines={1}>{updateLine(update)}</Text></Stack> : null}
          {update?.state === 'error' && update.version ? <Button label="다시 시도" size="sm" variant="ghost" onClick={() => void checkUpdate()} /> : null}
          {conn ? <Text type="supporting" color={conn.mode === 'none' ? 'secondary' : 'primary'} maxLines={1}>{MODE[conn.mode]}</Text> : null}
          {conn?.mode === 'none' || problem ? <Text type="supporting" color="secondary" maxLines={1}>{problem || conn?.detail}</Text> : null}
        </Stack>
      }
    />
  );
}
