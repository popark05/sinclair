// 닫힌 툴 집합의 단일 원천: 툴마다 설명·인자·엔진 실행을 한 곳에 둔다. 모델에 주는 JSON 스키마(toolSchemas)와
// 실행 전 검사기(checkToolCall)와 실행(run)이 모두 이 표에서 나오므로 셋이 어긋날 수 없다(계약 테스트가 지킨다).
import { EngineError, type Engine } from '@sinclair/protocol';
import { enterSecret } from './secret-entry.ts';
import { scrollToLabel } from './scroll-find.ts';

/** 인자 하나의 모양: 문자열(enum 으로 값 제한) 또는 0 이상의 정수(검사 뒤에는 글자로 넘긴다) */
export interface ParamSpec { type: 'string' | 'integer'; description: string; enum?: readonly string[] }

/** 실행에 필요한 것 중 모델이 주지 않는 것: 비밀값의 실제 값(루프·재생이 허용된 이름만 준다) */
export interface ActionContext {
  secret?(name: string): string | undefined;
  /** 이 루프의 앱(첫 화면의 패키지). restart_app 이 다시 띄울 대상 — 없으면 엔진의 기본 앱 */
  app?: string;
  /** tap_at 이 누를 기기 좌표. 루프가 안전 검사를 마친 뒤에만 준다 */
  point?: { x: number; y: number };
  /** act 의 중지·시간 한도. 오래 걸리는 툴(scroll_to)이 도중에 멈춘다 */
  signal?: AbortSignal;
}

export interface ActionSpec {
  description: string;
  params: Record<string, ParamSpec>;
  /** 엔진에 실행한다. done 처럼 화면을 건드리지 않는 툴은 아무것도 하지 않는다. 글을 돌려주면 그 턴의 결과로 모델에게 보인다 */
  run(engine: Engine, input: Record<string, string>, ctx?: ActionContext): Promise<void | string>;
  /** 루프를 멈추는 툴(진행 불가 — 실패지만 사유가 분명하다) */
  blocks?: boolean;
  /** 루프를 끝내는 툴(성공) */
  terminal?: boolean;
}

const ref: ParamSpec = { type: 'string', description: '대상 노드의 ref(관찰에 나온 @로 시작하는 값)' };

export const ACTIONS = {
  tap: {
    description: '노드 하나를 탭한다(버튼·링크·항목 선택).',
    params: { ref },
    run: (engine, { ref: r }) => engine.perform(r!, 'tap'),
  },
  type: {
    description: '입력란 노드에 글자를 입력한다. 기존 내용 뒤에 덧붙는다(비우지 않는다) — 새로 쓰려면 먼저 clear 로 비운다. 다음 화면에서 칸에 값이 보이면 입력된 것이다: 목표가 입력까지면 done 을 부른다.',
    params: { ref, text: { type: 'string', description: '입력할 글자' } },
    run: (engine, { ref: r, text }) => engine.perform(r!, 'type', text),
  },
  // 실기 버그 배시: type 은 덧붙이기만 해 칸을 바꿔 쓰는 시나리오(유효한 쿠폰 뒤 없는 코드)를 할 수 없었다
  clear: {
    description: '입력란의 내용을 모두 지운다. 칸에 이미 글자가 있는데 새로 써야 할 때 type 앞에 쓴다.',
    params: { ref },
    run: (engine, { ref: r }) => engine.perform(r!, 'clear'),
  },
  submit: {
    // 검색·전송 버튼이 화면이 아니라 키보드에만 있는 앱(YouTube 검색 등)은 이것 없이는 입력을 확정할 수 없다 — 실기기에서 입력·지우기를 반복하다 턴 한도로 실패했다
    description: '입력란의 내용을 확정한다: 키보드의 실행 키(검색·이동·완료·Enter)를 누른다. 방금 입력한 칸의 ref 를 준다. 화면에 검색·전송 버튼이 없을 때 쓴다.',
    params: { ref },
    run: (engine, { ref: r }) => engine.perform(r!, 'press', 'Enter'),
  },
  scroll: {
    description: '스크롤 가능한 노드를 위나 아래로 한 화면 스크롤한다. 찾는 항목의 글자를 알면 이것을 되풀이하지 말고 scroll_to 를 쓴다.',
    params: { ref, direction: { type: 'string', description: '스크롤 방향', enum: ['up', 'down'] } },
    // 느리게: 빠른 스와이프는 관성으로 한 화면 넘게 지나쳐, 목표 행이 내려도 올려도 보이지 않은 채 턴을 다 썼다(실기 SM-F956N 설정 앱)
    run: (engine, { ref: r, direction }) => engine.perform(r!, 'scroll', `${direction}:slow`),
  },
  scroll_to: {
    description: '글자로 항목을 찾을 때까지 화면의 목록을 스크롤한다(한 번 불러 여러 화면을 지나간다). 지금 화면에 없는 항목의 글자를 알 때 쓴다. 찾으면 다음 화면에 그 항목이 보인다 — 누르려면 그때 tap 한다. 찾은 것이 원하던 항목이 아니면 scroll 로 이어서 본다.',
    // 인자 이름이 text 가 아닌 까닭: 지난 턴 기록은 text(입력값)를 가린다 — 무엇을 찾았는지 모델이 기억해야 한다
    params: { label: { type: 'string', description: '찾을 항목에 적힌 글자(일부여도 된다)' }, direction: { type: 'string', description: '찾아 갈 쪽. 모르면 down', enum: ['up', 'down'] } },
    run: (engine, { label, direction }, ctx) => scrollToLabel(engine, label!, direction as 'up' | 'down', ctx?.signal),
  },
  back: {
    description: '이전 화면으로 돌아간다(시스템 뒤로).',
    params: {},
    run: async (engine) => {
      if (!engine.session) throw new EngineError('unsupported-action', `엔진 ${engine.name} 은 뒤로(session) 를 지원하지 않는다`);
      await engine.session.back();
    },
  },
  enter_secret: {
    description: '목표에 자리표시({{secret:이름}})로 주어진 비밀값(PIN·비밀번호·인증번호)을 넣는다. ref 가 입력칸이면 그 칸에 입력하고, 아니면 그 영역을 키패드로 보고 값의 글자마다 그 글자의 키를 누른다(누를 때마다 섞이는 보안 키패드도 된다). 값은 보이지 않는다 — 이름만 준다. 키패드의 숫자 키를 tap 으로 직접 누르지 않는다.',
    params: { ref, name: { type: 'string', description: '비밀값 이름 — 목표의 자리표시 {{secret:이름}} 의 이름(예: SIMPLE_PIN)' } },
    run: async (engine, { ref: r, name }, ctx) => {
      const value = ctx?.secret?.(name!);
      if (value === undefined) throw new EngineError('not-actionable', `쓸 수 없는 비밀값: ${name} — 목표에 주어진 자리표시만 쓸 수 있음`);
      await enterSecret(engine, r!, value);
      return '모두 넣었다. 다 넣으면 스스로 넘어가는 화면은 확인하는 몇 초 동안 그대로 보인다 — 틀렸다는 글이 없으면 다시 넣지 말고 화면이 바뀌는지 본다';
    },
  },
  blocked: {
    description: '목표를 더 진행할 수 없을 때 멈춘다: 목표에 주어지지 않은 비밀값(PIN·비밀번호·인증번호)이 필요하거나, 사람만 할 수 있는 단계(본인인증·캡차·생체인증·실물 확인)를 만났거나, 한 일의 결과나 지금 상태를 화면으로 알 수 없을 때. 값을 지어내지 않는다 — 추측한 숫자를 누르지 말고 이것을 부른다.',
    params: {
      reason: { type: 'string', description: '무엇 때문에 막혔는지(지금 화면의 근거)' },
      secret: { type: 'string', description: '필요한 비밀값에 붙일 이름(대문자·숫자·_, 예: SIMPLE_PIN). 비밀값 때문이 아니면 빈 문자열' },
    },
    run: async () => {},
    blocks: true,
  },
  done: {
    description: '목표를 이루었을 때 부른다(입력이 목표의 끝이면 칸에 값이 보이는 지금). 무엇을 확인했는지 summary 에 짧게 쓴다. 목표를 이루지 못했으면("결과를 알려 줘" 같은 목표라도 실패를 알리려고) done 을 부르지 않는다 — 진행할 수 없으면 blocked 를 부른다.',
    params: { summary: { type: 'string', description: '목표를 이룬 근거(화면에서 본 것)' } },
    run: async () => {},
    terminal: true,
  },
} satisfies Record<string, ActionSpec>;

export type ActionName = keyof typeof ACTIONS;

/** 그림 모드(screen-vision 06)의 탐색에만 더하는 툴. 기기를 움직이지 않고 녹화하지 않는다 — 루프가 화면을 찍어 다음 턴에 싣는다 */
export const VISION_ACTIONS = {
  look: {
    description: '지금 화면의 그림을 다음 턴에 함께 받는다(앱은 움직이지 않는다). 트리를 보고도 누를 대상을 고를 수 없을 때만 쓴다(그림이 이미 온 턴·화면 확인용으로는 쓰지 않는다) — 이름 없는 아이콘, 색·모양으로만 보이는 상태. 한 목표에 세 번까지이고, 개인정보가 보이는 화면 등에서는 거부된다.',
    params: {},
    run: async () => {},
  },
} satisfies Record<string, ActionSpec>;

/** 좌표 탭(screen-vision 08, 기본 꺼짐): 그림에는 보이지만 트리에 없는 대상. 좌표는 모델이 본 그림의 픽셀이고, 기기 좌표로 바꾸고 검사하는 것은 루프다(tap-at.ts) */
export const TAP_AT_ACTIONS = {
  tap_at: {
    description: '그림에는 보이지만 트리에 없는 대상(지도의 핀, 차트의 막대, 캔버스의 버튼, 줄 끝의 그려진 아이콘)을 한 번 탭한다. 대상이 트리의 노드이면 이것 말고 tap 을 쓴다. 이번 턴에 그림이 함께 왔을 때만 쓸 수 있다 — 지난 그림의 좌표를 쓰지 않는다. 누르면 다음 턴에 새 그림이 온다.',
    params: {
      x: { type: 'integer', description: '대상 가운데의 가로 픽셀(이번 턴 그림의 왼쪽 위가 0,0)' },
      y: { type: 'integer', description: '대상 가운데의 세로 픽셀' },
      what: { type: 'string', description: '무엇을 누르는지 짧게(예: 지도의 시청 핀)' },
    },
    run: async (engine, _input, ctx) => {
      if (!engine.performAt) throw new EngineError('unsupported-action', `엔진 ${engine.name} 은 좌표 탭을 지원하지 않는다`);
      if (!ctx?.point) throw new EngineError('not-actionable', '확인하지 않은 좌표는 누르지 않는다');
      await engine.performAt(ctx.point.x, ctx.point.y, 'tap');
    },
  },
} satisfies Record<string, ActionSpec>;

/**
 * 탐색(spec 0003)에만 있는 툴. 탐색 툴 표 = act 툴 − done + 이것들. restart_app 말고는 화면을 건드리지 않는다.
 * report_finding 은 루프가 발견으로 기록하고(재현 단계는 루프가 실행한 액션 요약을 붙인다), restart_app 은 앱을 다시 띄우며, end_exploration 은 탐색을 끝낸다
 */
export const EXPLORE_ONLY_ACTIONS = {
  report_finding: {
    description: '탐색 중 본 이상한 점 하나를 기록한다(앱 동작은 바꾸지 않는다). 지금 화면에 근거가 있을 때만 쓰고, 같은 문제를 두 번 기록하지 않는다. 재현 단계는 지금까지 실행한 액션으로 자동으로 붙으니 쓰지 않는다.',
    params: {
      kind: { type: 'string', description: 'issue = 결함으로 보임(틀린 값·깨진 문구·동작 안 함·오류 화면 없음), warning = 개선·의심(어색함·느림·애매한 안내)', enum: ['issue', 'warning'] },
      severity: { type: 'string', description: '사용자에게 주는 영향: critical(데이터 손실·진행 불가) high(주요 기능이 틀림) medium(우회 가능) low(사소함)', enum: ['critical', 'high', 'medium', 'low'] },
      summary: { type: 'string', description: '무엇이 잘못됐는지 한 줄(200자 이내). 화면의 근거를 담는다' },
      expected: { type: 'string', description: '기대 동작(300자 이내)' },
    },
    run: async () => {},
  },
  // 실기 버그 배시: 뒤로만 있으면 '재시작 뒤 상태' 관점(다시 열어도 장바구니가 남는가)을 아무 탐색도 덮지 못했다
  restart_app: {
    description: '앱을 종료하고 다시 띄운다(처음 화면부터). 앱을 다시 열었을 때 상태(담은 것·입력·설정)가 남는지 볼 때 쓴다. 앱 밖으로 나가는 동작이 아니다.',
    params: {},
    run: async (engine, _input, ctx) => {
      if (!engine.session) throw new EngineError('unsupported-action', `엔진 ${engine.name} 은 앱 다시 띄우기(session) 를 지원하지 않는다`);
      await engine.session.restart(ctx?.app);
    },
  },
  end_exploration: {
    description: '목표를 다 덮었을 때 탐색을 끝낸다. 무엇을 덮었고 무엇을 못 봤는지(금지돼 하지 않은 동작 포함) assessment 에 쓴다.',
    params: { assessment: { type: 'string', description: '덮은 것·못 본 것(1000자 이내)' } },
    run: async () => {},
    terminal: true,
  },
} satisfies Record<string, ActionSpec>;

const { done: _done, ...ACT_WITHOUT_DONE } = ACTIONS;
/** 탐색의 닫힌 툴 표: act 툴에서 done 을 빼고(탐색은 '목표 달성' 이 아니라 덮고 끝낸다) 탐색 툴을 더한다 */
export const EXPLORE_ACTIONS = { ...ACT_WITHOUT_DONE, ...EXPLORE_ONLY_ACTIONS };

export type ToolName = ActionName | keyof typeof EXPLORE_ONLY_ACTIONS | keyof typeof VISION_ACTIONS | keyof typeof TAP_AT_ACTIONS;
/** 루프가 쓰는 툴 표(act 또는 탐색) */
export type ToolTable = Readonly<Partial<Record<ToolName, ActionSpec>>>;
export interface ToolCall { name: string; input: unknown }
export interface CheckedCall { name: ToolName; input: Record<string, string> }

/** 모델 API 의 tool 정의 모양(이름·설명·JSON 스키마). 추가 속성을 막아 닫힌 스키마로 준다 */
export interface ToolSchema {
  name: ToolName;
  description: string;
  input_schema: { type: 'object'; additionalProperties: false; required: string[]; properties: Record<string, ParamSpec> };
}

/** 모든 인자가 필수다: 스키마의 required 와 검사기가 이 한 함수로 같은 목록을 본다 */
const requiredOf = (spec: ActionSpec): string[] => Object.keys(spec.params);

/** ParamSpec → JSON 스키마 속성. 옮길 필드를 명시해 ParamSpec 에 새 필드가 생겨도 스키마 키워드로 새지 않게 한다 */
const toSchemaProperty = (p: ParamSpec): ParamSpec => ({ type: p.type, description: p.description, ...(p.enum ? { enum: [...p.enum] } : {}) });

/** 매번 새 객체를 만든다: 실행기가 스키마를 고쳐도 ACTIONS 는 바뀌지 않는다 */
export function toolSchemas(table: ToolTable = ACTIONS): ToolSchema[] {
  return (Object.entries(table) as Array<[ToolName, ActionSpec]>).map(([name, a]) => ({
    name, description: a.description,
    input_schema: { type: 'object', additionalProperties: false, required: requiredOf(a), properties: Object.fromEntries(Object.entries(a.params).map(([k, p]) => [k, toSchemaProperty(p)])) },
  }));
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 실행 전 검사. 스키마와 같은 규칙(모든 인자 필수·문자열·enum·추가 인자 금지)을 같은 표에서 읽는다. 실패 사유는 모델에게 그대로 돌려준다 */
export function checkToolCall(call: ToolCall, table: ToolTable = ACTIONS): { ok: true; call: CheckedCall } | { ok: false; error: string } {
  if (!Object.hasOwn(table, call.name)) return { ok: false, error: `모르는 툴: ${call.name} (쓸 수 있는 툴: ${Object.keys(table).join(', ')})` };
  const name = call.name as ToolName;
  const spec: ActionSpec = table[name]!;
  if (!isRecord(call.input)) return { ok: false, error: `${name}: 인자는 객체여야 함` };
  const errors: string[] = [];
  for (const k of Object.keys(call.input)) if (!Object.hasOwn(spec.params, k)) errors.push(`${k}: ${name} 에 없는 인자`);
  for (const k of requiredOf(spec)) {
    const p = spec.params[k]!;
    const v = call.input[k];
    if (v === undefined) errors.push(`${k}: 필요한 인자`);
    else if (p.type === 'integer') { if (!Number.isInteger(v) || (v as number) < 0) errors.push(`${k}: 0 이상의 정수여야 함`); }
    else if (typeof v !== p.type) errors.push(`${k}: ${p.type} 이어야 함`);
    else if (p.enum && !p.enum.includes(v as string)) errors.push(`${k}: ${p.enum.join('|')} 중 하나여야 함`);
  }
  return errors.length ? { ok: false, error: `${name}: ${errors.join('; ')}` } : { ok: true, call: { name, input: Object.fromEntries(Object.entries(call.input).map(([k, v]) => [k, String(v)])) } };
}

/** 탐색 툴의 스키마(EXPLORE_ACTIONS) */
export const exploreToolSchemas = (): ToolSchema[] => toolSchemas(EXPLORE_ACTIONS);
