// 탐색하다 만난 오류를 알아본다(spec 0008 "오류"). 둘은 믿는 정도가 다르다.
// - 앱이 죽음·멈춤: 기기의 크래시 기록(engine.diagnostics)이나 Android 가 띄운 오류 창으로만. 앱이 사라진 것만으로는 죽었다고 하지 않는다(종료 버튼, 다른 앱을 여는 링크).
// - 오류 화면: 화면에 적힌 문구로 짐작한다. 도움말·기사에도 같은 말이 있어, 화면이 그 말을 하려고 뜬 것 같을 때만.
import { SCREEN_GRAPH_LIMITS, type Engine, type GraphPlatform, type GraphProblem, type SemanticNode } from '@sinclair/protocol';
import type { SeenElement, View } from './view.ts';

export type Fault = Pick<GraphProblem, 'by' | 'summary'> & { kind: 'crash' | 'anr'; /** 스택 등 전체 기록 */ detail?: string };

// ---- 앱이 죽음 ----

/** 기록은 조작보다 조금 앞에서부터 읽는다. Android 는 묻는 데 걸리는 시간만큼 늦게 재기 때문이고(초 아래는 버려 1초까지 더 앞이다), iPhone 은 기기가 적은 시각을 이 컴퓨터의 시각과 견주기 때문이다 */
const MARGIN_MS = 250, IOS_MARGIN_MS = 1_000;
/** 기기가 답하지 않아도 탐색을 오래 붙잡지 않는다. iPhone 은 기록이 생기기를 6초까지 기다린다 */
const READ_TIMEOUT_MS = 15_000;

/** 크래시 기록 읽기. 한 번 돌려준 기록은 다시 주지 않는다(시각이 적힌 것만) */
export class FaultReader {
  private readonly told = new Set<string>();
  private readonly margin: number;
  constructor(private readonly engine: Engine, platform: GraphPlatform) { this.margin = platform === 'ios' ? IOS_MARGIN_MS : MARGIN_MS; }
  /** startedAt(ms) 뒤에 새로 생긴 기록. 읽을 수 없으면 undefined */
  async since(startedAt: number): Promise<Fault[] | undefined> {
    if (!this.engine.diagnostics) return undefined;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), READ_TIMEOUT_MS); });
    const log = await Promise.race([this.engine.diagnostics({ sinceMs: Date.now() - startedAt + this.margin }), late]).catch(() => undefined).finally(() => clearTimeout(timer));
    return log?.crashes.flatMap(({ kind, at, summary, detail }): Fault[] => {
      const id = `${at}|${summary}`;
      if (at && this.told.has(id)) return [];
      this.told.add(id);
      return [{ kind, by: 'record', summary: cut(summary) || '사유가 적히지 않은 크래시', ...(detail ? { detail } : {}) }];
    });
  }
}

export interface ErrorDialog { title: string; kind: Fault['kind']; /** 앱을 끝내는 버튼 */ close?: SemanticNode; /** 그대로 두는 버튼 */ wait?: SemanticNode }
/** Android 가 띄운 '앱이 중단됨'·'응답하지 않음' 창. 글자는 언어마다 달라 버튼의 id 로만 본다 */
export function errorDialog(root: SemanticNode): ErrorDialog | undefined {
  const found = new Map<string, SemanticNode>();
  const visit = (n: SemanticNode): void => {
    const id = /^android:id\/(aerr_\w+|alertTitle)$/.exec(n.testId ?? '')?.[1];
    if (id && !found.has(id)) found.set(id, n);
    n.children?.forEach(visit);
  };
  visit(root);
  const close = found.get('aerr_close') ?? found.get('aerr_restart'), wait = found.get('aerr_wait');
  if (!close && !wait) return undefined;
  const t = found.get('alertTitle');
  return { title: cut(t?.name || t?.text || '') || '앱 오류 창', kind: wait ? 'anr' : 'crash', ...(close ? { close } : {}), ...(wait ? { wait } : {}) };
}

// ---- 오류 화면 ----

/** 일이 이미 잘못됐다고 말하는 문구만. '오류가 발생하면' 같은 안내, 빈 검색 결과, 입력을 고쳐 달라는 말은 아니다 */
const SAYS_ERROR: readonly RegExp[] = [
  /(오류|에러|문제|장애)(가|이)?\s*(발생(했|하였|해|하여)|생겼)/, /(일시적인?|알 수 없는|네트워크|서버|시스템|통신|내부)\s*(오류|에러|장애)(입니다|예요|이에요|로 |로인해|$)/,
  /(불러오지|가져오지|연결하지|처리하지|완료하지)\s*못(했|하였)/, /(불러올|가져올|연결할|처리할|표시할|열)\s*수\s*없(습니다|어요|음|었)/, /페이지를\s*찾을\s*수\s*없/, /(잠시|나중에|조금)[^.]{0,8}다시\s*시도/, /인터넷(에)?\s*연결(이|되어|되지|을 확인)/,
  /^(오류|에러|error)[!.]?$/i, /(오류|에러)\s*코드|\berror\s*code\b/i,
  /(?<!\bif )\bsomething (went|has gone) wrong\b/i, /\ban? (?:\w+ )?error (?:has |have )?occurred\b/i, /\binternal server error\b|\bbad gateway\b|\bservice (?:temporarily )?unavailable\b/i, /\bpage (?:not found|(?:could|can)(?:no|n['’])t be found)\b/i,
  /\b(?:could(?:n['’]t| not)|unable to|failed to|can(?:['’]t|not)) (?:load|connect|reach|fetch|complete|process|display)\b/i, /\b(?:please )?try again later\b/i, /\bno internet(?: connection)?\b|\b(?:not|aren['’]t|isn['’]t) connected to the internet\b/i,
];
const RETRY = /다시\s*시도|재시도|새로\s*고침|\b(?:retry|try again|reload|refresh)\b/i;
/** 이보다 긴 글은 안내가 아니라 내용(기사, 도움말)이다 */
const MAX_NOTICE = 120;
/** 오류 말고 적힌 글이 이만큼까지면 그 말을 하려고 뜬 화면이다 */
const FEW_WORDS = 4;

const cut = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, SCREEN_GRAPH_LIMITS.problemText);
const taps = (e: SeenElement): boolean => e.does.includes('tap');

/** 버튼·탭·입력 칸 밖에 적힌 글자. 버튼 안의 글자는 그 버튼의 이름이다(도움말 목록의 "오류가 발생했어요") */
function freeWords(view: View): SeenElement[] {
  const controls = view.elements.filter((e) => taps(e) || e.selected);
  const inside = (e: SeenElement): boolean => controls.some((c) => { const o = c.node.rect, r = e.node.rect; return o && r && o.x <= r.x && o.y <= r.y && r.x + r.width <= o.x + o.width && r.y + r.height <= o.y + o.height; });
  return view.elements.filter((e) => e.label && !e.does.length && !e.selected && !inside(e));
}
const noticesOf = (view: View): string[] => freeWords(view).map((e) => cut(e.label)).filter((t) => [...t].length <= MAX_NOTICE && SAYS_ERROR.some((r) => r.test(t)));
const plain = (s: string): string => s.replace(/\d+/g, '0').toLowerCase();

/**
 * 이 화면이 오류를 알리는가: 그 문구. before 는 조작 앞의 화면(앱을 막 띄웠으면 없음), here 는 그 화면에 그대로 있는가, pressed 는 누른 것의 이름.
 * 문구만으로는 부족하고 하나가 더 있어야 한다: 있던 화면 위에 새로 나타났거나, 화면의 제목이거나, 다시 시도 버튼이 있거나, 다른 글이 거의 없다
 */
export function errorNotice(view: View, o: { before?: View | undefined; here?: boolean; pressed?: string | undefined } = {}): string | undefined {
  if (view.loading) return undefined;
  const old = new Set(o.before ? noticesOf(o.before).map(plain) : []);
  // 누른 것에 적혀 있던 말이면 그 제목의 글을 연 것이다
  const fresh = noticesOf(view).filter((t) => !old.has(plain(t)) && !(o.pressed && plain(o.pressed).includes(plain(t))));
  if (!fresh.length) return undefined;
  const strong = o.here || fresh.includes(cut(view.title)) || view.elements.some((e) => taps(e) && RETRY.test(e.label)) || new Set(freeWords(view).map((e) => cut(e.label))).size - fresh.length <= FEW_WORDS;
  return strong ? fresh[0] : undefined;
}
