// 에이전트 세션(studio 05): 목표를 넣어 실행하면 작업 프로세스가 고른 기기에서 agent.act(실제 모델)를 돌리고,
// 턴이 오는 대로 타임라인에 쌓는다. 실행 중엔 중지, 끝나면 결과. 지금 화면에 대한 판정(agent.assert)도 더할 수 있다.
// 세션 기록(목표·턴·판정·녹화)은 onRecord 로 넘겨 내보내기(06)가 쓴다.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { List, ListItem } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';
import { Selector } from '@astryxdesign/core/Selector';
import { isStartApp, SECRET_NAME_RE, type AgentStatus, type Judgment, type SessionResult, type StudioApi, type TurnView } from '../../shared/studio-ipc.ts';
import { EXPECT_MATCHERS, expectCode, locatorCode, type ExpectMatcher, type JudgeQuery } from '../../shared/expect-judge.ts';
import { Banner } from '@astryxdesign/core/Banner';
import { Spinner } from '@astryxdesign/core/Spinner';
import { OutcomeIcon, secondsText, useElapsed, type Activity } from './activity.tsx';
import { stepText } from './step-text.ts';
import { useCommands } from './useCommands.ts';
import { ExportPanel } from './ExportPanel.tsx';
import type { SessionStart } from './GraphPanel.tsx';

export interface SessionRecord { goal: string; turns: TurnView[]; /** 단계마다 걸린 ms(화면에 보이는 용도) */ took?: number[]; /** 전체 걸린 초 */ seconds?: number; result?: SessionResult; judgments: Judgment[] }
/** 요소 판정의 대상(Inspector·화면에서 고른 노드의, 그 화면에서 하나로 정해지는 첫 locator 후보) */
export interface JudgeTarget { query: JudgeQuery; code: string; text?: string; value?: string }

/** 판정 목록 한 줄 */
export const judgmentText = (j: Judgment): string => (j.kind === 'expect' ? `${j.pass ? '통과' : '실패'} · ${expectCode(locatorCode(j.query), j.matcher, j.expected)}` : `${j.pass ? '참' : '거짓'} · ${j.statement}`);

const styles: Record<string, CSSProperties> = {
  // 높이를 채우지 않는다: 채우면 아래 칸(코드 내보내기 등)이 길어질 때 단계 목록이 0px 로 눌렸다. 넘치면 탭이 스크롤한다
  panel: { padding: 'var(--spacing-4)' },
  row: { alignItems: 'center' },
};

/** 끝난 세션의 띠: 됐는지, 왜인지, 얼마나 들었는지 */
export function resultView(r: SessionResult, seconds?: number): { status: 'success' | 'warning' | 'error'; title: string; why: string; cost: string } {
  const cost = [`${r.turns}단계`, ...(seconds !== undefined ? [secondsText(seconds)] : []), `AI 호출 ${r.modelCalls}회`, ...(r.inputTokens !== undefined ? [`입력 ${r.inputTokens.toLocaleString('en-US')}토큰`] : [])].join(' · ');
  if (r.blocked) return { status: 'warning', title: '막혀서 멈췄어요', why: `${r.blocked.reason}${r.blocked.secret ? ` · 비밀값 ${r.blocked.secret} 이 필요해요. 아래 비밀값 칸에 넣고 다시 실행해 주세요` : ''}`, cost };
  return r.ok ? { status: 'success', title: '성공했어요', why: r.summary ?? '', cost } : { status: 'error', title: '실패했어요', why: r.reason ?? '', cost };
}

export interface SessionPanelProps {
  api: StudioApi; deviceId: string; appId?: string; onRecord?: (r: SessionRecord) => void;
  /** 세션이 기기를 쓰는 중인지(Workspace 가 화면 폴링을 멈춘다) */
  onBusyChange?: (busy: boolean) => void;
  /** 턴 하나가 끝날 때마다(Workspace 가 화면을 한 번 받는다) */
  onTurn?: () => void;
  /** 요소 판정 대상(고른 노드). 없으면 요소 판정 줄 대신 안내 */
  target?: JudgeTarget;
  /** 데몬의 Run 이 이 기기를 쓰는 중: 세션·판정을 막는다(같은 기기를 두 쪽이 조작하게 되고 줄 경합으로 둘 다 느려진다) */
  deviceInUse?: boolean;
  /** 기기 표시 이름(Cycle 타깃 열 이름) */
  deviceLabel?: string;
  /** Console 의 열기 요청(studio-console 06): 목표를 채우고 출처를 보인다(실행은 사람이). nonce 가 바뀔 때마다 */
  goalRequest?: { goal: string; label: string; nonce: number };
  /** 그래프 탭에서 고른 화면(studio-graph 06): 실행하면 그 화면까지 간 뒤 목표를 시작한다 */
  startFrom?: SessionStart;
  onClearStart?: () => void;
  /** 탭의 점과 아래 상태 줄 */
  onActivity?: (a: Activity | undefined) => void;
  /** 보이는 탭인가(메뉴·단축키) */
  active?: boolean;
}

export function SessionPanel({ api, deviceId, appId, onRecord, onBusyChange, onTurn, target, deviceInUse, deviceLabel, goalRequest, startFrom, onClearStart, onActivity, active }: SessionPanelProps) {
  const [matcher, setMatcher] = useState<ExpectMatcher>('visible');
  const [expected, setExpected] = useState('');
  // 대상이 바뀌면 값 칸을 그 노드의 글자·값으로 채운다(글자·값 검사의 출발점)
  useEffect(() => { setExpected(target?.value ?? target?.text ?? ''); }, [target?.code, target?.text, target?.value]);
  const [status, setStatus] = useState<AgentStatus>();
  const [goal, setGoal] = useState('');
  // 비밀값(agent-secrets 03): 값은 이 화면의 메모리에만(저장하지 않는다), 목록에는 이름만. 실행할 때 작업 프로세스로 넘긴다
  const [secrets, setSecrets] = useState<Record<string, string>>({});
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
  const [problem, setProblem] = useState('');
  /** 앱 처음부터 시작(studio 08): 내보낸 테스트는 app.restart 로 처음 화면에서 시작하므로 세션도 같은 화면에서 */
  const [fresh, setFresh] = useState(true);
  const current = useRef<string>(undefined);
  const startedAt = useRef(0), turnAt = useRef(0);
  /** 고른 화면으로 가는 중: 몇 번째 조작인지 */
  const [walk, setWalk] = useState<{ step: number; total: number; label: string }>();
  // 고른 화면이 바뀌면 앞 세션의 출처 문구는 맞지 않다
  useEffect(() => { if (startFrom) setOpenedFrom(''); }, [startFrom]);

  useEffect(() => { void api.agentStatus().then(setStatus, (err: unknown) => setStatus({ ready: false, reason: err instanceof Error ? err.message : String(err) })); }, [api]);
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
    if (p.type === 'done' && p.result.blocked?.secret) setSecretName(p.result.blocked.secret);
    if (p.type === 'done') { current.current = undefined; setSessionId(undefined); }
  }), [api, onRecord, onTurn]);

  const running = sessionId !== undefined;
  const elapsed = useElapsed(running);
  /** 코드 내보내기를 펼쳤는가. 끝나자마자 펼치면 한 일과 결과를 밀어낸다 */
  const [codeOpen, setCodeOpen] = useState(false);
  const lastTurn = record?.turns.at(-1);
  const result = record?.result ? resultView(record.result, record.seconds) : undefined;
  const doing = walk ? `시작할 화면으로 가고 있어요(${walk.step}/${walk.total}) · ${walk.label}` : lastTurn ? `${record!.turns.length}단계: ${stepText(lastTurn)}` : '화면을 살펴보고 있어요';
  useEffect(() => { onActivity?.(running ? { state: 'running', text: doing } : result ? { state: result.status === 'success' ? 'ok' : 'fail', text: result.why ? `${result.title} · ${result.why}` : result.title } : undefined); },
    [running, doing, result?.title, result?.why, onActivity]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onBusyChange?.(running); }, [running, onBusyChange]);
  const canRestart = !!appId && isStartApp(appId);
  const restartApp = !startFrom && canRestart && fresh ? appId : undefined;
  const canRun = !!deviceId && !!status?.ready && !!goal.trim() && !running && !deviceInUse;
  const addSecret = (): void => {
    const name = secretName.trim();
    if (!SECRET_NAME_RE.test(name)) { setProblem('비밀값 이름은 대문자로 시작하는 대문자·숫자·_ (예: SIMPLE_PIN)'); return; }
    if (secretValue.length < 4) { setProblem('비밀값은 4자 이상이어야 함(짧은 값은 기록에서 안전하게 가릴 수 없다)'); return; }
    setSecrets((s) => ({ ...s, [name]: secretValue }));
    // 러너 규칙: 목표에 자리표시로 주어진 비밀값만 쓴다 — 목표에 덧붙여 내보낸 테스트·녹화 키도 같은 문장이 되게
    const placeholder = `{{secret:${name}}}`;
    if (!goal.includes(placeholder)) setGoal((g) => `${g.trimEnd()}\n비밀값 ${name}: ${placeholder}`.trimStart());
    setSecretName(''); setSecretValue(''); setProblem('');
  };
  const run = async (): Promise<void> => {
    setProblem('');
    const missing = [...goal.matchAll(/\{\{secret:([A-Z][A-Z0-9_]*)\}\}/g)].map((m) => m[1]!).filter((n) => !(n in secrets));
    if (missing.length) { setProblem(`비밀값 ${[...new Set(missing)].join(', ')} 의 값을 넣어 주세요(아래 비밀값 칸)`); return; }
    try {
      setCodeOpen(false);
      startedAt.current = turnAt.current = Date.now();
      setRecord({ goal: goal.trim(), turns: [], judgments: [] });
      const used = Object.fromEntries(Object.entries(secrets).filter(([n]) => goal.includes(`{{secret:${n}}}`)));
      const opts = { ...(restartApp ? { restartApp } : {}), ...(startFrom ? { from: { handle: startFrom.handle, screen: startFrom.screen, ...(startFrom.avoid.length ? { avoid: startFrom.avoid } : {}) } } : {}), ...(Object.keys(used).length ? { secrets: used } : {}) };
      const { sessionId: id } = await api.startSession(deviceId, goal.trim(), Object.keys(opts).length ? opts : undefined);
      current.current = id;
      setSessionId(id);
    } catch (err) { setProblem(err instanceof Error ? err.message : String(err)); }
  };
  useCommands(api, active !== false, { run: () => { if (canRun) void run(); }, stop: () => { if (sessionId) void api.stopSession(sessionId); } });
  const judge = async (): Promise<void> => {
    const st = statement.trim();
    if (!st || !deviceId) return;
    try {
      const j = await api.assertNow(deviceId, st);
      addJudgment({ ...j, statement: st });
      setStatement('');
    } catch (err) { setProblem(err instanceof Error ? err.message : String(err)); }
  };

  const addJudgment = (j: Judgment): void => setRecord((r) => { const next = { ...(r ?? { goal: '', turns: [], judgments: [] }), judgments: [...(r?.judgments ?? []), j] }; onRecord?.(next); return next; });
  const needsValue = EXPECT_MATCHERS[matcher].needsValue;
  const judgeElement = async (): Promise<void> => {
    if (!target || !deviceId) return;
    try {
      const v = await api.expectCheck(deviceId, target.query, matcher, needsValue ? expected : undefined);
      addJudgment({ kind: 'expect', query: target.query, matcher, ...(needsValue ? { expected } : {}), ...v });
    } catch (err) { setProblem(err instanceof Error ? err.message : String(err)); }
  };

  const why = !deviceId ? '기기를 고르세요' : deviceInUse ? 'Run 이 이 기기를 쓰는 중 — 끝난 뒤 실행하세요' : status && !status.ready ? status.reason : undefined;
  return (
    <Stack as="section" aria-label="세션" direction="vertical" gap={3} style={styles.panel}>
      {openedFrom ? <Text type="supporting" color="secondary">Console 에서 열림 · {openedFrom} — 목표를 확인하고 실행하세요</Text> : null}
      <TextArea label="목표" value={goal} onChange={(v) => setGoal(v)} rows={2} placeholder='예: YouTube 앱에서 "florence guerin 영화" 를 검색해 결과 목록을 연다' />
      {startFrom ? (
        <Stack as="section" aria-label="시작할 화면" direction="horizontal" gap={2}>
          <StackItem size="fill">
            <Text>시작할 화면: {startFrom.title}</Text>
            <Text type="supporting" color="secondary">{startFrom.appName} 앱을 다시 띄우고 {startFrom.route.length ? `${startFrom.route.join(' → ')} 순서로 눌러 그 화면까지 간 뒤` : '그 화면이 뜨면'} 목표를 시작한다</Text>
          </StackItem>
          <Button label="빼기" aria-label="시작할 화면 빼기" size="sm" variant="ghost" isDisabled={running} onClick={() => onClearStart?.()} />
        </Stack>
      ) : <CheckboxInput
        label="앱 처음부터 시작"
        description={canRestart ? `${appId} 를 종료하고 다시 띄운 뒤 시작 — 내보낸 테스트와 같은 시작 화면` : '툴바에 앱 id(웹 기기는 시작 URL)를 넣으면 쓸 수 있음 — 지금 화면에서 시작'}
        value={canRestart && fresh}
        onChange={(v) => setFresh(v)}
        isDisabled={!canRestart || running}
      />}
      <Stack as="section" aria-label="비밀값 칸" direction="vertical" gap={1}>
        <Stack direction="horizontal" gap={2}>
          <TextInput label="비밀값 이름" isLabelHidden size="sm" placeholder="비밀값 이름 (예: SIMPLE_PIN)" value={secretName} onChange={(v) => setSecretName(v.toUpperCase())} />
          <TextInput label="비밀값 값" isLabelHidden size="sm" type="password" placeholder="값 (저장하지 않음)" value={secretValue} onChange={(v) => setSecretValue(v)} />
          <Button label="비밀값 추가" size="sm" variant="secondary" isDisabled={!secretName.trim() || !secretValue || running} onClick={addSecret} />
        </Stack>
        {Object.keys(secrets).length ? (
          <List aria-label="비밀값">
            {Object.keys(secrets).map((n) => <ListItem key={n} label={`${n} · ••••`} endContent={<Button label="지우기" aria-label={`${n} 지우기`} size="sm" variant="ghost" isDisabled={running} onClick={() => setSecrets((s) => { const { [n]: _drop, ...rest } = s; return rest; })} />} />)}
          </List>
        ) : <Text type="supporting" color="secondary">앱 중간 PIN·비밀번호는 비밀값으로 — 값은 이 창의 메모리에만 있고 모델·기록·내보낸 코드에는 이름만 간다</Text>}
      </Stack>
      <Stack direction="horizontal" gap={2} style={styles.row}>
        {running
          ? <Button label="중지" variant="destructive" size="sm" onClick={() => void api.stopSession(sessionId)} />
          : <Button label="실행" variant="primary" size="sm" isDisabled={!canRun} onClick={() => void run()} />}
        {running ? <Spinner size="sm" aria-label="실행 중" /> : null}
        <Text type="supporting" color={running ? 'primary' : 'secondary'} maxLines={2} hasTabularNumbers>{running ? `${secondsText(elapsed)} · ${doing}` : why ?? (status?.model ? `모델 ${status.model}` : '')}</Text>
      </Stack>
      {record && result ? (
        <Stack as="output" aria-label="세션 결과" direction="vertical" gap={2}>
          <Banner status={result.status} title={result.title} description={<Stack direction="vertical" gap={1}>{result.why ? <Text>{result.why}</Text> : null}<Text type="supporting" color="secondary">{result.cost}</Text></Stack>}
            endContent={record.result!.ok && !running ? <Button label={codeOpen ? '코드 닫기' : '코드 보기'} size="sm" variant="secondary" aria-expanded={codeOpen} onClick={() => setCodeOpen((o) => !o)} /> : undefined} />
        </Stack>
      ) : null}
      {codeOpen && record?.result?.ok && !running ? <ExportPanel api={api} record={record} {...(appId ? { appId } : {})} deviceId={deviceId} {...(deviceLabel ? { deviceLabel } : {})} /> : null}
      {problem ? <Text type="supporting" color="secondary">{problem}</Text> : null}
      {record && (record.turns.length || running) ? (
        <List aria-label="한 일" density="compact">
          {record.turns.map((t, i) => (
            <ListItem key={i} startContent={<OutcomeIcon outcome={t.result === 'ok' ? 'ok' : 'blocked'} />} label={`${i + 1}. ${stepText(t)}`} {...(t.detail && t.result !== 'ok' && !t.guard ? { description: t.detail } : {})}
              endContent={record.took?.[i] !== undefined ? <Text type="supporting" color="secondary" hasTabularNumbers>{`${(record.took[i]! / 1000).toFixed(1)}초`}</Text> : undefined} />
          ))}
          {running ? <ListItem startContent={<OutcomeIcon outcome="running" />} label={walk ? '시작할 화면으로 가고 있어요' : '다음에 할 일을 정하고 있어요'} /> : null}
        </List>
      ) : null}
      <Stack direction="horizontal" gap={2}>
        <StackItem size="fill">
          <TextInput label="판정 문장" isLabelHidden size="sm" width="100%" placeholder="지금 화면에서 참이어야 할 문장 — 예: 검색 결과 목록이 열려 있다" value={statement} onChange={(v) => setStatement(v)} />
        </StackItem>
        <Button label="판정" size="sm" variant="secondary" isDisabled={!deviceId || !status?.ready || running || !!deviceInUse || !statement.trim()} onClick={() => void judge()} />
      </Stack>
      {target ? (
        <Stack as="section" aria-label="요소 판정" direction="vertical" gap={1}>
          <Text type="supporting" color="secondary" maxLines={2}>선택한 노드: {target.code}</Text>
          <Stack direction="horizontal" gap={2}>
            <Selector label="검사 종류" isLabelHidden size="sm" variant="secondary" options={Object.entries(EXPECT_MATCHERS).map(([value, m]) => ({ value, label: m.label }))} value={matcher} onChange={(v) => { if (v) setMatcher(v as ExpectMatcher); }} />
            {needsValue ? <StackItem size="fill"><TextInput label="판정 값" isLabelHidden size="sm" width="100%" placeholder="기대하는 글자·값" value={expected} onChange={(v) => setExpected(v)} /></StackItem> : null}
            <Button label="요소 판정" size="sm" variant="secondary" isDisabled={!deviceId || running || !!deviceInUse} onClick={() => void judgeElement()} />
          </Stack>
        </Stack>
      ) : <Text type="supporting" color="secondary">기기 화면에서 누르거나 테스트 탭의 화면 트리에서 노드를 고르면 요소 판정(모델 없이 보인다·글자·값·체크 검사)을 더할 수 있음</Text>}
      <List aria-label="판정">
        {(record?.judgments ?? []).map((j, i) => <ListItem key={i} label={judgmentText(j)} description={j.reason} />)}
      </List>
    </Stack>
  );
}
