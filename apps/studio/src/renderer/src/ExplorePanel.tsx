// 탐색 탭(studio-graph 03): 툴바의 기기에서 툴바의 앱을 돌며 화면을 찾는다. 조작 수와 누르지 않을 버튼을 정하고 시작·중지, 도는 동안 찾은 수와 한 일, 끝나면 그래프 탭으로.
import { useEffect, useState } from 'react';
import { Stack } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Button } from '@astryxdesign/core/Button';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Text } from '@astryxdesign/core/Text';
import { isStartApp, MAX_EXPLORE_STEPS, type StudioApi } from '../../shared/studio-ipc.ts';
import { OutcomeIcon, type Activity } from './activity.tsx';
import { ProblemBanner } from './problem.tsx';
import { useCommands } from './useCommands.ts';
import { useExploration, type ExplorationState } from './useExploration.ts';

const DEFAULT_STEPS = 60;
/** 누르지 않을 버튼은 앱마다 기억한다: 다시 돌릴 때 빠뜨리면 누르면 안 되는 것을 누른다 */
const avoidKey = (app: string): string => `sinclair.explore.avoid.${app}`;
/** 처음 여는 앱에 미리 적어 두는 이름. 예시로만 보이고 비어 있던 칸을 채워진 줄 알고 시작하면 로그아웃·결제를 눌렀다. 사람이 지우면 지운 대로 기억한다 */
export const DEFAULT_AVOID = ['로그아웃', '회원 탈퇴', '탈퇴하기', '결제하기', '구매하기', '주문하기', '삭제', 'Log out', 'Sign out', 'Delete account', 'Pay now', 'Place order'].join('\n');
export const remembered = (app: string): string => { try { return localStorage.getItem(avoidKey(app)) ?? DEFAULT_AVOID; } catch { return DEFAULT_AVOID; } };
export const avoidList = (text: string): string[] => [...new Set(text.split('\n').map((l) => l.trim()).filter(Boolean))];

const END: Record<NonNullable<ExplorationState['done']>['endedBy'], string> = { done: '갈 수 있는 곳을 다 돌았어요', budget: '정한 만큼 눌렀어요', stopped: '중지했어요', 'system-alert': 'iOS 알림창에 막혔어요. 기기에서 직접 누른 뒤 다시 시작해 주세요' };
export function explorationText(s: ExplorationState): string {
  const found = `화면 ${s.screens}개 · 이동 ${s.moves}개`;
  if (s.error) return s.error.saved ? `탐색이 멈췄어요 · ${found}까지 저장했어요` : '탐색하지 못했어요';
  if (s.done) return `${END[s.done.endedBy]} · ${found}${s.done.detail ? ` (${s.done.detail})` : ''}`;
  if (s.stopping) return `지금 누르는 것까지만 하고 중지해요 · ${found}`;
  return s.running ? (s.steps ? `탐색하고 있어요 · ${found}` : '앱을 켜고 있어요') : '';
}

export function ExplorePanel({ api, deviceId, deviceLabel, appId, deviceInUse, onBusyChange, onActivity, active, onOpenSettings, onOpenGraph }: { onOpenSettings?: () => void; api: StudioApi; deviceId: string; deviceLabel: string; appId: string; /** 데몬의 Run 이 이 기기를 쓰는 중 */ deviceInUse?: boolean; onBusyChange?: (busy: boolean) => void; /** 탭의 점과 아래 상태 줄 */ onActivity?: (a: Activity | undefined) => void; /** 보이는 탭인가(메뉴·단축키) */ active?: boolean; onOpenGraph: (id: string) => void }) {
  const { state, start, stop } = useExploration(api);
  const [steps, setSteps] = useState(DEFAULT_STEPS);
  const [avoid, setAvoid] = useState('');
  const app = appId.trim();
  useEffect(() => { setAvoid(remembered(app)); }, [app]);
  useEffect(() => { onBusyChange?.(state.running); }, [state.running, onBusyChange]);
  const changeAvoid = (text: string): void => { setAvoid(text); try { localStorage.setItem(avoidKey(app), text); } catch { /* 기억하지 못해도 된다 */ } };

  const [confirming, setConfirming] = useState(false);
  const missing = !deviceId ? '위에서 기기를 고르면 시작할 수 있어요' : !app ? '위에 앱 id(웹은 시작 주소)를 넣으면 시작할 수 있어요' : !isStartApp(app) ? '위에 넣은 앱 id나 시작 주소가 올바르지 않아요' : deviceInUse ? '다른 테스트 실행이 이 기기를 쓰고 있어요' : '';
  const isEmpty = !avoidList(avoid).length;
  const begin = (): void => { setConfirming(false); void start({ deviceId, app, steps, avoid: avoidList(avoid) }); };
  const pressStart = (): void => { if (missing || state.running) return; if (isEmpty) setConfirming(true); else begin(); };
  useCommands(api, active !== false, { run: pressStart, stop: () => void stop() });
  const text = explorationText(state);
  useEffect(() => { onActivity?.(state.running ? { state: 'running', text } : state.error ? { state: 'fail', text } : state.done ? { state: 'ok', text } : undefined); }, [text, state.running, state.error, state.done, onActivity]);
  const saved = state.id && (state.done || state.error?.saved);
  return (
    <Stack as="section" aria-label="탐색" direction="vertical" gap={3} padding={4}>
      <Stack direction="vertical" gap={1}>
        <Text>앱을 돌며 서로 다른 화면을 찾아 지도로 남겨요</Text>
        <Text type="supporting" color="secondary">보이는 버튼은 무엇이든 눌러요. 테스트용 계정으로 하고, 누르면 안 되는 것은 아래에 적어 주세요. 화면 그림은 이 컴퓨터에만 저장해요</Text>
      </Stack>
      <Text type="supporting" aria-label="탐색 대상">{missing || `${deviceLabel} · ${app}`}</Text>
      <NumberInput label="누를 횟수" size="sm" min={1} max={MAX_EXPLORE_STEPS} step={10} isIntegerOnly isWheelEnabled={false} description="이만큼 누르면 멈춰요. 다 돌면 그 전에 끝나요" value={steps} onChange={setSteps} isDisabled={state.running} />
      <TextArea label="누르지 않을 버튼" size="sm" rows={5} description="한 줄에 하나씩 적어 주세요. 이름이 똑같은 버튼만 건너뛰어요" value={avoid} onChange={changeAvoid} isDisabled={state.running} />
      {isEmpty && !state.running ? <Stack direction="horizontal"><Button label="흔한 위험 버튼 넣기" size="sm" variant="ghost" onClick={() => changeAvoid(DEFAULT_AVOID)} /></Stack> : null}
      <Stack direction="horizontal" gap={2}>
        <Button label="탐색 시작" size="sm" variant="primary" isDisabled={!!missing || state.running} onClick={pressStart} />
        {state.running ? <Button label="중지" size="sm" variant="secondary" isDisabled={!state.id || state.stopping} onClick={() => void stop()} /> : null}
        {saved ? <Button label="그래프 보기" size="sm" variant="secondary" onClick={() => onOpenGraph(state.id!)} /> : null}
      </Stack>
      <AlertDialog isOpen={confirming} onOpenChange={setConfirming} title="누르지 않을 버튼이 비어 있어요" description="이대로 시작하면 로그아웃이나 결제 버튼도 누를 수 있어요."
        cancelLabel="돌아가서 채우기" actionLabel="그래도 시작" onAction={begin} />
      {state.running || state.done || state.error ? (
        <Stack direction="vertical" gap={2}>
          <Stack direction="horizontal" gap={2}>
            <OutcomeIcon outcome={state.running ? 'running' : state.error ? 'fail' : 'ok'} />
            <Text role="status" aria-label="탐색 상태">{text}</Text>
          </Stack>
          {state.error ? <ProblemBanner problem={{ title: state.error.saved ? '탐색이 도중에 멈췄어요' : '탐색하지 못했어요', error: state.error.message }} {...(state.error.saved ? {} : { onRetry: pressStart })} onOpenSettings={onOpenSettings} /> : null}
          {state.max ? <ProgressBar label="누른 횟수" value={state.steps} max={state.max} hasValueLabel formatValueLabel={(v, max) => `${v} / ${max}`} /> : null}
          {/* 최근 것이 위로 */}
          <List aria-label="한 일">{state.lines.toReversed().map((l) => <ListItem key={l.n} label={l.text} />)}</List>
        </Stack>
      ) : null}
    </Stack>
  );
}
