// 에이전트 세션(studio 05): 목표를 넣어 실행하면 작업 프로세스가 고른 기기에서 agent.act(실제 모델)를 돌리고,
// 턴이 오는 대로 타임라인에 쌓는다. 실행 중엔 중지, 끝나면 결과. 지금 화면에 대한 판정(agent.assert)도 더할 수 있다.
// 세션 기록(목표·턴·판정·녹화)은 onRecord 로 넘겨 내보내기(06)가 쓴다.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { List, ListItem } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';
import { Selector } from '@astryxdesign/core/Selector';
import { isStartApp, SECRET_NAME_RE, type AgentStatus, type Judgment, type SessionMapView, type SessionResult, type StudioApi, type TurnView } from '../../shared/studio-ipc.ts';
import { EXPECT_MATCHERS, expectCode, locatorCode, type ExpectMatcher, type JudgeQuery } from '../../shared/expect-judge.ts';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Banner } from '@astryxdesign/core/Banner';
import { Spinner } from '@astryxdesign/core/Spinner';
import { OutcomeIcon, secondsText, useElapsed, type Activity } from './activity.tsx';
import { explain, ProblemBanner, type Problem } from './problem.tsx';
import { stepText } from './step-text.ts';
import { useCommands } from './useCommands.ts';
import { ExportPanel } from './ExportPanel.tsx';
import type { SessionStart } from './map-model.ts';

export interface SessionRecord { goal: string; turns: TurnView[]; /** 단계마다 걸린 ms(화면에 보이는 용도) */ took?: number[]; /** 전체 걸린 초 */ seconds?: number; startedAt?: number; result?: SessionResult; judgments: Judgment[] }
/** 요소 판정의 대상(Inspector·화면에서 고른 노드의, 그 화면에서 하나로 정해지는 첫 locator 후보) */
export interface JudgeTarget { query: JudgeQuery; code: string; text?: string; value?: string }

/** 판정 목록 한 줄 */
export const judgmentText = (j: Judgment): string => (j.kind === 'expect' ? `${j.pass ? '맞아요' : '달라요'} · ${expectCode(locatorCode(j.query), j.matcher, j.expected)}` : `${j.pass ? '맞아요' : '달라요'} · ${j.statement}`);

const styles: Record<string, CSSProperties> = {
  row: { alignItems: 'center' },
  keep: { flexShrink: 0 },
  options: { paddingTop: 'var(--spacing-2)' },
};

/** 끝난 세션의 띠: 됐는지, 왜인지, 얼마나 들었는지 */
export function resultView(r: SessionResult, seconds?: number): { status: 'success' | 'warning' | 'error'; title: string; why: string; cost: string } {
  const cost = [`${r.turns}단계`, ...(seconds !== undefined ? [secondsText(seconds)] : []), `AI 호출 ${r.modelCalls}회`, ...(r.inputTokens !== undefined ? [`입력 ${r.inputTokens.toLocaleString('en-US')}토큰`] : [])].join(' · ');
  if (r.blocked) return { status: 'warning', title: '막혀서 멈췄어요', why: `${r.blocked.reason}${r.blocked.secret ? ` · 비밀값 ${r.blocked.secret} 을(를) 넣고 다시 실행해 주세요` : ''}`, cost };
  if (r.ok) return { status: 'success', title: '성공했어요', why: r.summary ?? '', cost };
  if (r.reason?.includes('중지됨')) return { status: 'warning', title: '중지했어요', why: '', cost };
  return { status: 'error', title: '실패했어요', why: r.reason ? explain(r.reason).why : '', cost };
}

/** 세션이 지나간 화면을 이은 지도 한 줄 */
export function mapText(map: NonNullable<SessionResult['map']>): string {
  if ('failed' in map) return `지나간 화면을 화면 흐름에 잇지 못했어요 · ${map.failed}`;
  const more = [map.screens && !map.isNew ? `새 화면 ${map.screens}개` : '', map.problems ? `오류 표시 ${map.problems}개` : ''].filter(Boolean);
  return [map.isNew ? `지나간 화면 ${map.passed}개로 이 앱의 화면 흐름을 만들었어요` : `지나간 화면 ${map.passed}개를 이 앱의 화면 흐름에 이었어요`, ...more].join(' · ');
}

export interface SessionPanelProps {
  api: StudioApi; deviceId: string; appId?: string; onRecord?: (r: SessionRecord) => void;
  /** 세션이 기기를 쓰는 중인지(Workspace 가 화면 폴링을 멈춘다) */
  onBusyChange?: (busy: boolean) => void;
  /** 턴 하나가 끝날 때마다(Workspace 가 화면을 한 번 받는다) */
  onTurn?: () => void;
  /** 요소 판정 대상(고른 노드). 없으면 요소 판정 줄 대신 안내 */
  target?: JudgeTarget;
  /** '지금 화면 확인하기' 를 펼치고 접을 때: 펼친 동안만 기기 화면을 눌러 대상을 고른다 */
  onCheckOpen?: (open: boolean) => void;
  /** 데몬의 Run 이 이 기기를 쓰는 중: 세션·판정을 막는다(같은 기기를 두 쪽이 조작하게 되고 줄 경합으로 둘 다 느려진다) */
  deviceInUse?: boolean;
  /** 기기 표시 이름(Cycle 타깃 열 이름) */
  deviceLabel?: string;
  /** Console 의 열기 요청(studio-console 06): 목표를 채우고 출처를 보인다(실행은 사람이). nonce 가 바뀔 때마다 */
  goalRequest?: { goal: string; label: string; nonce: number };
  /** 지도에서 고른 화면(studio-graph 06): 실행하면 그 화면까지 간 뒤 목표를 시작한다 */
  startFrom?: SessionStart;
  onClearStart?: () => void;
  /** 탭의 점과 아래 상태 줄 */
  onActivity?: (a: Activity | undefined) => void;
  /** 보이는 탭인가(메뉴·단축키) */
  active?: boolean;
  /** 옆 칸의 맨 앞에 있는가: 가려져 있으면 메뉴·단축키의 '실행' 은 받지 않는다('중지' 는 받는다) */
  isFront?: boolean;
  /** 탐색이 이 기기를 쓰는 중 */
  isExploring?: boolean;
  onOpenSettings?: () => void;
  /** 지나간 화면을 지도에 이었다. 연 지도를 다시 읽는다 */
  onMapped?: (map: SessionMapView) => void;
  /** 세션이 간 순서만 지도에서 본다 */
  onShowPath?: (map: SessionMapView) => void;
  /** 저장한 테스트를 테스트 탭에서 연다 */
  onOpenTest?: (file: string) => void;
}

export function SessionPanel({ api, deviceId, appId, onRecord, onBusyChange, onTurn, target, onCheckOpen, deviceInUse, deviceLabel, goalRequest, startFrom, onClearStart, onActivity, active, isFront = true, isExploring, onOpenSettings, onOpenTest, onMapped, onShowPath }: SessionPanelProps) {
  const [matcher, setMatcher] = useState<ExpectMatcher>('visible');
  const [expected, setExpected] = useState('');
  // 대상이 바뀌면 값 칸을 그 노드의 글자·값으로 채운다(글자·값 검사의 출발점)
  useEffect(() => { setExpected(target?.value ?? target?.text ?? ''); }, [target?.code, target?.text, target?.value]);
  const [status, setStatus] = useState<AgentStatus>();
  const [goal, setGoal] = useState('');
  // 비밀값(agent-secrets 03): 값은 이 화면의 메모리에만(저장하지 않는다), 목록에는 이름만. 실행할 때 작업 프로세스로 넘긴다
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [checkOpen, setCheckOpen] = useState(false);
  const [secretName, setSecretName] = useState('');
  const [secretValue, setSecretValue] = useState('');
  const [openedFrom, setOpenedFrom] = useState('');
  useEffect(() => {
    if (!goalRequest) return;
    if (goalRequest.goal) setGoal(goalRequest.goal);
    setOpenedFrom(goalRequest.label);
  }, [goalRequest?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const [sessionId, setSessionId] = useState<string>();
  const [record, setRecord] = useState<SessionRecord>();
  const [statement, setStatement] = useState('');
  const [problem, setProblem] = useState<Problem>();
  /** 앱 처음부터 시작(studio 08): 내보낸 테스트는 app.restart 로 처음 화면에서 시작하므로 세션도 같은 화면에서 */
  const [fresh, setFresh] = useState(true);
  const current = useRef<string>(undefined);
  const startedAt = useRef(0), turnAt = useRef(0);
  /** 고른 화면으로 가는 중: 몇 번째 조작인지 */
  const [walk, setWalk] = useState<{ step: number; total: number; label: string }>();
  // 고른 화면이 바뀌면 앞 세션의 출처 문구는 맞지 않다
  useEffect(() => { if (startFrom) setOpenedFrom(''); }, [startFrom]);

  const checkAgent = useCallback((): void => { void api.agentStatus().then(setStatus, (err: unknown) => setStatus({ ready: false, reason: err instanceof Error ? err.message : String(err) })); }, [api]);
  useEffect(checkAgent, [checkAgent]);
  useEffect(() => api.onEvent((e) => {
    if (e.kind !== 'session' || e.sessionId !== current.current) return;
    const p = e.payload;
    if (p.type === 'walk') { setWalk(p); return; }
    setWalk(undefined);
    const at = Date.now(), took = at - turnAt.current, seconds = Math.round((at - startedAt.current) / 1000);
    setRecord((r) => {
      if (!r) return r;
      const next = p.type === 'turn'
        ? { ...r, turns: [...r.turns.slice(0, p.index), p.turn], took: [...(r.took ?? []).slice(0, p.index), took] }
        : { ...r, result: p.result, seconds };
      if (p.type === 'done') onRecord?.(next);
      return next;
    });
    if (p.type === 'turn') { turnAt.current = at; onTurn?.(); }
    if (p.type === 'done' && p.result.blocked?.secret) { setSecretName(p.result.blocked.secret); setOptionsOpen(true); }
    if (p.type === 'done') { current.current = undefined; setSessionId(undefined); if (p.result.map && 'graph' in p.result.map) onMapped?.(p.result.map); }
  }), [api, onRecord, onTurn, onMapped]);

  const running = sessionId !== undefined;
  const elapsed = useElapsed(running);
  const lastTurn = record?.turns.at(-1);
  const result = record?.result ? resultView(record.result, record.seconds) : undefined;
  const doing = walk ? `시작할 화면으로 가고 있어요(${walk.step}/${walk.total}) · ${walk.label}` : lastTurn ? `${record!.turns.length}단계: ${stepText(lastTurn)}` : '화면을 살펴보고 있어요';
  useEffect(() => { onActivity?.(running ? { state: 'running', text: doing } : result ? { state: result.status === 'success' ? 'ok' : 'fail', text: result.why ? `${result.title} · ${result.why}` : result.title } : undefined); },
    [running, doing, result?.title, result?.why, onActivity]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onBusyChange?.(running); }, [running, onBusyChange]);
  const canRestart = !!appId && isStartApp(appId);
  const restartApp = !startFrom && canRestart && fresh ? appId : undefined;
  const isTaken = !!deviceInUse || !!isExploring;
  const canRun = !!deviceId && !!status?.ready && !!goal.trim() && !running && !isTaken;
  const addSecret = (): void => {
    const name = secretName.trim();
    if (!SECRET_NAME_RE.test(name)) { setProblem({ title: '비밀값 이름은 영어 대문자로 시작하고 대문자, 숫자, 밑줄(_)만 쓸 수 있어요. 예: SIMPLE_PIN' }); return; }
    if (secretValue.length < 4) { setProblem({ title: '비밀값은 네 글자보다 짧을 수 없어요. 짧으면 기록에서 안전하게 가리지 못해요' }); return; }
    setSecrets((s) => ({ ...s, [name]: secretValue }));
    // 러너 규칙: 목표에 자리표시로 주어진 비밀값만 쓴다 — 목표에 덧붙여 내보낸 테스트·녹화 키도 같은 문장이 되게
    const placeholder = `{{secret:${name}}}`;
    if (!goal.includes(placeholder)) setGoal((g) => `${g.trimEnd()}\n비밀값 ${name}: ${placeholder}`.trimStart());
    setSecretName(''); setSecretValue(''); setProblem(undefined);
  };
  const run = async (): Promise<void> => {
    setProblem(undefined);
    const missing = [...goal.matchAll(/\{\{secret:([A-Z][A-Z0-9_]*)\}\}/g)].map((m) => m[1]!).filter((n) => !(n in secrets));
    if (missing.length) { setOptionsOpen(true); setProblem({ title: `비밀값 ${[...new Set(missing)].join(', ')} 의 값을 넣어 주세요` }); return; }
    try {
      startedAt.current = turnAt.current = Date.now();
      setRecord({ goal: goal.trim(), turns: [], judgments: [], startedAt: startedAt.current });
      const used = Object.fromEntries(Object.entries(secrets).filter(([n]) => goal.includes(`{{secret:${n}}}`)));
      const opts = { ...(restartApp ? { restartApp } : {}), ...(startFrom ? { from: { handle: startFrom.handle, screen: startFrom.screen, ...(startFrom.avoid.length ? { avoid: startFrom.avoid } : {}) } } : {}), ...(Object.keys(used).length ? { secrets: used } : {}) };
      const { sessionId: id } = await api.startSession(deviceId, goal.trim(), Object.keys(opts).length ? opts : undefined);
      current.current = id;
      setSessionId(id);
    } catch (err) { setRecord(undefined); setProblem({ title: '세션을 시작하지 못했어요', error: err }); }
  };
  useCommands(api, active !== false, { run: () => { if (canRun && isFront) void run(); }, stop: () => { if (sessionId) void api.stopSession(sessionId); } });
  const judge = async (): Promise<void> => {
    const st = statement.trim();
    if (!st || !deviceId) return;
    try {
      const j = await api.assertNow(deviceId, st);
      addJudgment({ ...j, statement: st });
      setStatement('');
    } catch (err) { setProblem({ title: '지금 화면을 확인하지 못했어요', error: err }); }
  };

  const addJudgment = (j: Judgment): void => setRecord((r) => { const next = { ...(r ?? { goal: '', turns: [], judgments: [] }), judgments: [...(r?.judgments ?? []), j] }; onRecord?.(next); return next; });
  const needsValue = EXPECT_MATCHERS[matcher].needsValue;
  const judgeElement = async (): Promise<void> => {
    if (!target || !deviceId) return;
    try {
      const v = await api.expectCheck(deviceId, target.query, matcher, needsValue ? expected : undefined);
      addJudgment({ kind: 'expect', query: target.query, matcher, ...(needsValue ? { expected } : {}), ...v });
    } catch (err) { setProblem({ title: '지금 화면을 확인하지 못했어요', error: err }); }
  };

  const why = !deviceId ? '위에서 기기를 골라 주세요' : deviceInUse ? '다른 테스트 실행이 이 기기를 쓰고 있어요. 끝나면 실행할 수 있어요' : isExploring ? '탐색이 이 기기를 쓰고 있어요. 끝나거나 중지하면 실행할 수 있어요' : undefined;
  return (
    <Stack as="section" aria-label="세션" direction="vertical" gap={3}>
      {openedFrom ? <Text type="supporting" color="secondary">웹 콘솔에서 열었어요 · {openedFrom}. 목표를 확인하고 실행해 주세요</Text> : null}
      <TextArea label="목표" value={goal} onChange={(v) => setGoal(v)} rows={3} placeholder='예: YouTube 앱에서 "florence guerin 영화" 를 검색해 결과 목록을 연다' />
      {startFrom ? (
        <Stack as="section" aria-label="시작할 화면" direction="horizontal" gap={2}>
          <StackItem size="fill">
            <Text display="block">시작할 화면: {startFrom.title}</Text>
            <Text type="supporting" color="secondary" display="block">{startFrom.appName} 앱을 다시 켜고 {startFrom.route.length ? `${startFrom.route.join(' → ')} 순서로 눌러 그 화면까지 간 뒤` : '그 화면이 보이면'} 목표를 시작해요</Text>
          </StackItem>
          <Button label="빼기" style={styles.keep} aria-label="시작할 화면 빼기" size="sm" variant="ghost" isDisabled={running} onClick={() => onClearStart?.()} />
        </Stack>
      ) : null}
      {/* 가끔 바꾸는 것은 접어 두고, 지금 값은 줄에 보인다. 비밀값을 넣어야 하면 스스로 펼친다 */}
      <Collapsible isOpen={optionsOpen} onOpenChange={setOptionsOpen} trigger={<Text type="supporting">{`옵션 · ${[...(startFrom ? [] : [canRestart && fresh ? '앱 처음부터 시작' : '지금 화면에서 시작']), Object.keys(secrets).length ? `비밀값 ${Object.keys(secrets).length}개` : '비밀값 없음'].join(' · ')}`}</Text>}>
        <Stack direction="vertical" gap={3} style={styles.options}>
          {startFrom ? null : <CheckboxInput
            label="앱 처음부터 시작"
            description={canRestart ? `${appId} 앱을 끄고 다시 켠 뒤 시작해요. 저장한 테스트도 같은 화면에서 시작해요` : '지금 보이는 화면에서 시작해요. 처음부터 시작하려면 위에 앱 id(웹은 시작 주소)를 넣어 주세요'}
            value={canRestart && fresh}
            onChange={(v) => setFresh(v)}
            isDisabled={!canRestart || running}
          />}
          <Stack as="section" aria-label="비밀값 칸" direction="vertical" gap={1}>
            <Stack direction="vertical" gap={2}>
              <TextInput label="비밀값 이름" isLabelHidden size="sm" placeholder="비밀값 이름 (예: SIMPLE_PIN)" value={secretName} onChange={(v) => setSecretName(v.toUpperCase())} />
              <TextInput label="비밀값 값" isLabelHidden size="sm" type="password" placeholder="값 (저장하지 않아요)" value={secretValue} onChange={(v) => setSecretValue(v)} />
              <Button label="비밀값 추가" size="sm" variant="secondary" isDisabled={!secretName.trim() || !secretValue || running} onClick={addSecret} />
            </Stack>
            {Object.keys(secrets).length ? (
              <List aria-label="비밀값">
                {Object.keys(secrets).map((n) => <ListItem key={n} label={`${n} · ••••`} endContent={<Button label="지우기" aria-label={`${n} 지우기`} size="sm" variant="ghost" isDisabled={running} onClick={() => setSecrets((s) => { const { [n]: _drop, ...rest } = s; return rest; })} />} />)}
              </List>
            ) : <Text type="supporting" color="secondary">앱에서 묻는 PIN이나 비밀번호를 넣어 두세요. 값은 저장하지 않고, AI와 기록에는 이름만 보내요</Text>}
          </Stack>
        </Stack>
      </Collapsible>
      <Stack direction="horizontal" gap={2} style={styles.row}>
        {running
          ? <Button label="중지" variant="destructive" size="sm" onClick={() => void api.stopSession(sessionId)} />
          : <Button label="실행" variant="primary" size="sm" isDisabled={!canRun} onClick={() => void run()} />}
        {running ? <Spinner size="sm" aria-label="실행 중" /> : null}
        <Text type="supporting" color={running ? 'primary' : 'secondary'} maxLines={2} hasTabularNumbers>{running ? `${secondsText(elapsed)} · ${doing}` : why ?? (status?.ready ? `AI 연결됨${status.model ? ` · ${status.model}` : ''}` : status ? '' : 'AI 연결을 확인하고 있어요')}</Text>
      </Stack>
      {record && result ? (
        <Stack as="output" aria-label="세션 결과" direction="vertical" gap={2}>
          <Banner status={result.status} title={result.title} description={<Stack direction="vertical" gap={1}>{result.why ? <Text>{result.why}</Text> : null}<Text type="supporting" color="secondary">{result.cost}</Text></Stack>}
          />
          {record.result?.map ? (
            <Stack direction="horizontal" gap={2} style={styles.row}>
              <StackItem size="fill"><Text type="supporting" color="secondary">{mapText(record.result.map)}</Text></StackItem>
              {'graph' in record.result.map && record.result.map.path[1] > record.result.map.path[0] && onShowPath ? <Button label="이 순서만 보기" size="sm" variant="secondary" style={styles.keep} onClick={() => { const m = record.result!.map!; if ('graph' in m) onShowPath(m); }} /> : null}
            </Stack>
          ) : null}
        </Stack>
      ) : null}
      {record?.result?.ok && !running ? <ExportPanel key={record.startedAt} api={api} onOpenTest={onOpenTest} onOpenSettings={onOpenSettings} record={record} {...(appId ? { appId } : {})} deviceId={deviceId} {...(deviceLabel ? { deviceLabel } : {})} /> : null}
      {status && !status.ready ? <ProblemBanner status="warning" problem={{ title: 'AI가 연결되지 않아 세션을 실행할 수 없어요', error: status.reason ?? '까닭을 알 수 없어요' }} onRetry={checkAgent} onOpenSettings={onOpenSettings} /> : null}
      {problem ? <ProblemBanner status={problem.error === undefined ? 'warning' : 'error'} problem={problem} onOpenSettings={onOpenSettings} onDismiss={() => setProblem(undefined)} /> : null}
      {record && (record.turns.length || running) ? (
        <List aria-label="한 일" density="compact">
          {record.turns.map((t, i) => (
            <ListItem key={i} startContent={<OutcomeIcon outcome={t.result === 'ok' ? 'ok' : 'blocked'} />} label={`${i + 1}. ${stepText(t)}`} {...(t.detail && t.result !== 'ok' && !t.guard ? { description: t.detail } : {})}
              endContent={record.took?.[i] !== undefined ? <Text type="supporting" color="secondary" hasTabularNumbers>{`${(record.took[i]! / 1000).toFixed(1)}초`}</Text> : undefined} />
          ))}
          {running ? <ListItem startContent={<OutcomeIcon outcome="running" />} label={walk ? '시작할 화면으로 가고 있어요' : '다음에 할 일을 정하고 있어요'} /> : null}
        </List>
      ) : null}
      <Collapsible isOpen={checkOpen} onOpenChange={(o) => { setCheckOpen(o); onCheckOpen?.(o); }} trigger={<Text weight="semibold">지금 화면 확인하기</Text>}>
        <Stack direction="vertical" gap={2} style={styles.options}>
          <Stack direction="horizontal" gap={2}>
            <StackItem size="fill">
              <TextInput label="확인할 문장" isLabelHidden size="sm" width="100%" placeholder="지금 화면이 어때야 하나요? 예: 검색 결과 목록이 열려 있다" value={statement} onChange={(v) => setStatement(v)} />
            </StackItem>
            <Button label="화면 확인" size="sm" variant="secondary" isDisabled={!deviceId || !status?.ready || running || isTaken || !statement.trim()} onClick={() => void judge()} />
          </Stack>
          {target ? (
            <Stack as="section" aria-label="요소 확인" direction="vertical" gap={1}>
              <Text type="supporting" color="secondary" maxLines={2}>고른 요소: {target.code}</Text>
              <Stack direction="horizontal" gap={2}>
                <Selector label="검사 종류" isLabelHidden size="sm" variant="secondary" options={Object.entries(EXPECT_MATCHERS).map(([value, m]) => ({ value, label: m.label }))} value={matcher} onChange={(v) => { if (v) setMatcher(v as ExpectMatcher); }} />
                {needsValue ? <StackItem size="fill"><TextInput label="기대하는 값" isLabelHidden size="sm" width="100%" placeholder="기대하는 글자나 값" value={expected} onChange={(v) => setExpected(v)} /></StackItem> : null}
                <Button label="요소 확인" size="sm" variant="secondary" isDisabled={!deviceId || running || isTaken} onClick={() => void judgeElement()} />
              </Stack>
            </Stack>
          ) : <Text type="supporting" color="secondary">기기 화면에서 요소를 누르면 그 요소의 글자나 값도 AI 없이 확인할 수 있어요</Text>}
        </Stack>
      </Collapsible>
      <List aria-label="확인한 것">
        {(record?.judgments ?? []).map((j, i) => <ListItem key={i} label={judgmentText(j)} description={j.reason} />)}
      </List>
    </Stack>
  );
}
