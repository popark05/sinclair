// 녹화 캐시(recording-cache 08): 입력한 글자가 이번 실행의 값인가.
// 목표에 적힌 값("회사 이름 Nimbus")과 모델이 스스로 지은 값(메모 글)은 흐름의 데이터라 재생해도 된다. 하지만 화면에서 읽은 값(인증 코드·참조번호·옮겨 적은 이름)과
// 오늘을 기준으로 셈한 날짜·시각은 이번 실행의 것이다 — 다음 실행의 앱은 다른 값을 줄 수 있어, 옛 값을 다시 치면 틀린 상태로 '재생 성공' 이 된다.
// 그런 입력은 녹화의 gap 이 되어 재생이 거기서 멈추고 에이전트가 이어받아 지금 화면에서 값을 다시 얻는다.
// 설계는 reference/e2e 의 derived 판정을 참고해 다시 썼다(코드 복사 없음).
import type { CacheGapReason, SemanticNode } from '@sinclair/protocol';

/** 모델이 이 act 에서 본 것 */
export interface StepEvidence {
  /** 화면들이 보여 준 글자(노드마다 이름·글자 각각). 입력칸이 방금 친 값을 되비추는 것은 shownTexts 가 이미 뺐다 */
  shown?: Iterable<string>;
  /** 모델이 스크린샷을 받았는가. 그림 속 글자는 트리에 없으므로 목표에 없는 값은 그림에서 읽었을 수 있다 */
  pixels?: boolean;
}

const EDITABLE = new Set(['textbox', 'searchbox', 'combobox']);
function* walk(n: SemanticNode): Generator<SemanticNode> { yield n; for (const c of n.children ?? []) yield* walk(c); }

/** 한 화면이 모델에게 보여 준 글자: 노드마다 이름·글자(입력칸은 이름만 — 글자는 담긴 내용이다), secure 노드는 보이지 않는다 */
export function shownTexts(root: SemanticNode): string[] {
  const out: string[] = [];
  for (const n of walk(root)) {
    if (n.states?.secure) continue;
    if (n.name) out.push(n.name);
    if (n.text && !EDITABLE.has(n.role)) out.push(n.text);
  }
  return out;
}

const normalize = (t: string): string => t.toLowerCase().replace(/\s+/g, ' ').trim();
const WORD_CHAR = /[\p{L}\p{N}]/u;

/** 글자가 한 덩어리 단어로 들어 있는가: "123" 이 "n20123" 안에 있는 것은 화면이 그 값을 보인 것이 아니다 */
function hasWord(text: string, needle: string): boolean {
  for (let from = 0; ;) {
    const at = text.indexOf(needle, from);
    if (at === -1) return false;
    const before = at === 0 ? ' ' : text[at - 1]!;
    const after = at + needle.length >= text.length ? ' ' : text[at + needle.length]!;
    if (!WORD_CHAR.test(before) && !WORD_CHAR.test(after)) return true;
    from = at + 1;
  }
}

/** 데이터 모양: 공백 없는 한 덩어리에 숫자가 있다(TK-4972, 482913). 숫자가 '글자 모양' 의 대리 검사다 — "하나" 같은 단어는 화면 문장 속에 있어도 읽어 옮긴 값으로 보지 않는다 */
const isDataShaped = (needle: string): boolean => !/\s/u.test(needle) && /\p{N}/u.test(needle);

const DATE_OR_TIME = new RegExp([
  String.raw`\b\d{4}-\d{1,2}-\d{1,2}\b`,
  String.raw`\b\d{1,4}[/.]\d{1,2}[/.]\d{1,4}\b`,
  String.raw`\b\d{1,2}:\d{2}\b`,
  String.raw`\d{4}\s*년`,
  String.raw`\d{1,2}\s*월\s*\d{1,2}\s*일`,
].join('|'), 'u');

/** 목표에 적힌 글자인가(목표의 값은 흐름의 입력이라 재생한다) */
const isLiteral = (needle: string, goal: string): boolean => normalize(goal).includes(needle);

function shownReason(needle: string, shown: Iterable<string>): 'whole-node' | 'minted-token' | undefined {
  const dataShaped = isDataShaped(needle);
  let minted = false;
  for (const text of shown) {
    const t = normalize(text);
    if (t === needle) return 'whole-node';
    if (dataShaped && hasWord(t, needle)) minted = true;
  }
  return minted ? 'minted-token' : undefined;
}

/** 입력한 글자가 이번 실행의 값이면 그 이유, 재생해도 되는 값(목표에 적힌 것·모델이 지은 것)이면 undefined */
export function derivedReason(value: string, goal: string, evidence: StepEvidence = {}): CacheGapReason | undefined {
  const needle = normalize(value);
  if (needle === '' || isLiteral(needle, goal)) return undefined;
  if (evidence.pixels === true) return 'pixels';
  return shownReason(needle, evidence.shown ?? []) ?? (DATE_OR_TIME.test(value) ? 'date' : undefined);
}

/**
 * 여러 칸에 이어서 나눠 친 값을 이어 붙인 것이 이번 실행의 값인가. 한 자리씩(또는 세 자리씩) 나눠 치면 조각마다는 화면의 한 단어가 아니라
 * 개별 판정을 지나지만, 이어 붙이면 화면이 보인 코드 전체다. 이어 붙인 값은 화면 규칙만 본다(날짜·픽셀은 조각마다 이미 봤다).
 */
export function derivedJoinReason(joined: string, goal: string, shown: Iterable<string>): 'whole-node' | 'minted-token' | undefined {
  const needle = normalize(joined);
  if (needle === '' || isLiteral(needle, goal)) return undefined;
  return shownReason(needle, shown);
}
