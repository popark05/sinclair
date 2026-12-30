// 탐색 탭(studio-graph 03): 툴바의 기기에서 툴바의 앱을 돌며 화면을 찾는다. 조작 수와 누르지 않을 버튼을 정하고 시작·중지, 도는 동안 찾은 수와 한 일, 끝나면 그래프 탭으로.
import { useEffect, useState } from 'react';
import { Stack } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Button } from '@astryxdesign/core/Button';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Text } from '@astryxdesign/core/Text';
import { isStartApp, MAX_EXPLORE_STEPS, type StudioApi } from '../../shared/studio-ipc.ts';
import { useExploration, type ExplorationState } from './useExploration.ts';

const DEFAULT_STEPS = 60;
/** 누르지 않을 버튼은 앱마다 기억한다: 다시 돌릴 때 빠뜨리면 누르면 안 되는 것을 누른다 */
const avoidKey = (app: string): string => `sinclair.explore.avoid.${app}`;
export const remembered = (app: string): string => { try { return localStorage.getItem(avoidKey(app)) ?? ''; } catch { return ''; } };
export const avoidList = (text: string): string[] => [...new Set(text.split('\n').map((l) => l.trim()).filter(Boolean))];

const END: Record<NonNullable<ExplorationState['done']>['endedBy'], string> = { done: '갈 수 있는 곳을 다 돎', budget: '조작 수를 다 씀', stopped: '중지함', 'system-alert': 'iOS 시스템 알림창에 막힘. 기기에서 직접 누른 뒤 다시 시작' };
export function explorationText(s: ExplorationState): string {
  const found = `화면 ${s.screens}개 · 이동 ${s.moves}개`;
  if (s.error) return `탐색을 멈춤${s.error.saved ? `(${found}까지 저장됨)` : ''}: ${s.error.message}`;
  if (s.done) return `끝: ${found} — ${END[s.done.endedBy]}${s.done.detail ? ` (${s.done.detail})` : ''}`;
  if (s.stopping) return `중지하는 중(지금 조작까지) · ${found}`;
  return s.running ? (s.steps ? `탐색 중 · ${found}` : '앱을 띄우는 중') : '';
}

export function ExplorePanel({ api, deviceId, deviceLabel, appId, deviceInUse, onBusyChange, onOpenGraph }: { api: StudioApi; deviceId: string; deviceLabel: string; appId: string; /** 데몬의 Run 이 이 기기를 쓰는 중 */ deviceInUse?: boolean; onBusyChange?: (busy: boolean) => void; onOpenGraph: (id: string) => void }) {
  const { state, start, stop } = useExploration(api);
  const [steps, setSteps] = useState(DEFAULT_STEPS);
  const [avoid, setAvoid] = useState('');
  const app = appId.trim();
  useEffect(() => { setAvoid(remembered(app)); }, [app]);
  useEffect(() => { onBusyChange?.(state.running); }, [state.running, onBusyChange]);
  const changeAvoid = (text: string): void => { setAvoid(text); try { localStorage.setItem(avoidKey(app), text); } catch { /* 기억하지 못해도 된다 */ } };

  const missing = !deviceId ? '툴바에서 기기를 고르면 시작할 수 있음' : !app ? '툴바에 앱(웹은 시작 URL)을 넣으면 시작할 수 있음' : !isStartApp(app) ? '툴바의 앱 id 나 시작 URL 이 올바르지 않음' : deviceInUse ? '데몬이 이 기기로 테스트를 돌리는 중' : '';
  const saved = state.id && (state.done || state.error?.saved);
  return (
    <Stack as="section" aria-label="탐색" direction="vertical" gap={3} padding={4}>
      <Stack direction="vertical" gap={1}>
        <Text>앱을 돌며 서로 다른 화면을 찾아 지도로 남긴다</Text>
        <Text type="supporting" color="secondary">보이는 버튼은 무엇이든 누른다. 테스트용 계정으로 돌리고, 누르면 안 되는 것은 아래에 적는다. 화면 그림은 이 컴퓨터에만 저장한다</Text>
      </Stack>
      <Text type="supporting" aria-label="탐색 대상">{missing || `${deviceLabel} · ${app}`}</Text>
      <NumberInput label="조작 수" size="sm" min={1} max={MAX_EXPLORE_STEPS} step={10} isIntegerOnly isWheelEnabled={false} description="이만큼 누르면 멈춘다. 다 돌면 그 전에 끝난다" value={steps} onChange={setSteps} isDisabled={state.running} />
      <TextArea label="누르지 않을 버튼" size="sm" rows={3} description="한 줄에 하나. 이름 전체가 같은 버튼만 건너뛴다(대소문자 무시)" placeholder={'로그아웃\n결제하기'} value={avoid} onChange={changeAvoid} isDisabled={state.running} />
      <Stack direction="horizontal" gap={2}>
        <Button label="탐색 시작" size="sm" variant="primary" isDisabled={!!missing || state.running} onClick={() => void start({ deviceId, app, steps, avoid: avoidList(avoid) })} />
        {state.running ? <Button label="중지" size="sm" variant="secondary" isDisabled={!state.id || state.stopping} onClick={() => void stop()} /> : null}
        {saved ? <Button label="그래프 보기" size="sm" variant="secondary" onClick={() => onOpenGraph(state.id!)} /> : null}
      </Stack>
      {state.running || state.done || state.error ? (
        <Stack direction="vertical" gap={2}>
          <Text role="status" aria-label="탐색 상태">{explorationText(state)}</Text>
          {state.max ? <ProgressBar label="조작" value={state.steps} max={state.max} hasValueLabel formatValueLabel={(v, max) => `${v} / ${max}`} /> : null}
          {/* 최근 것이 위로 */}
          <List aria-label="한 일">{state.lines.toReversed().map((l) => <ListItem key={l.n} label={l.text} />)}</List>
        </Stack>
      ) : null}
    </Stack>
  );
}
