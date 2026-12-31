// 탐색하다 만난 오류를 알아본다(spec 0008 "오류"). 앱이 죽은 것은 확실하고, 나머지는 짐작이다.
// - 앱이 죽음·멈춤: 기기의 크래시 기록(engine.diagnostics)이나 Android 가 띄운 오류 창으로만. 앱이 사라진 것만으로는 죽었다고 하지 않는다(종료 버튼, 다른 앱을 여는 링크).
// - 오류 화면: 화면에 적힌 문구로 짐작한다. 도움말·기사에도 같은 말이 있어, 화면이 그 말을 하려고 뜬 것 같을 때만.
// - 빈 화면: 보이는 것이 거의 없는 화면. 그림도 단색에 가까울 때만(트리를 주지 않는 게임·지도는 그림이 차 있다).
// - 로그에만 남은 오류: 화면은 멀쩡한데 앱이 예외나 실패한 요청을 적었다. 무엇이 오류인지는 엔진이 가른다(DeviceLogsResult.errors).
import { SCREEN_GRAPH_LIMITS, isBackLabel, type DeviceLogsResult, type Engine, type GraphPlatform, type GraphProblem, type SemanticNode } from '@sinclair/protocol';
import type { SeenElement, View } from './view.ts';

export type Fault = Pick<GraphProblem, 'by' | 'summary'> & { kind: 'crash' | 'anr'; /** 그때의 기록 전체(스택과 앱 로그) */ detail?: string };

// ---- 앱이 죽음, 그 순간의 로그 ----

/** 기록은 조작보다 조금 앞에서부터 읽는다. Android 는 묻는 데 걸리는 시간만큼 늦게 재기 때문이고(초 아래는 버려 1초까지 더 앞이다), iPhone 은 기기가 적은 시각을 이 컴퓨터의 시각과 견주기 때문이다 */
const MARGIN_MS = 250, IOS_MARGIN_MS = 1_000;
/** 기기가 답하지 않아도 탐색을 오래 붙잡지 않는다. iPhone 은 기록이 생기기를 6초까지 기다린다 */
const READ_TIMEOUT_MS = 15_000;
const DAY_MS = 86_400_000;

/** 로그의 두 시각(MM-DD HH:MM:SS.mmm) 사이의 ms. 해를 적지 않으므로 새해를 넘긴 것은 하루보다 가깝게 돌아온다. 그 형식이 아니면 undefined */
export function msBefore(at: string | undefined, now: string | undefined): number | undefined {
  const ms = (s: string | undefined): number | undefined => { const m = /^(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{3})/.exec(s ?? ''); return m ? Date.UTC(2000, Number(m[1]) - 1, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) : undefined; };
  const a = ms(at), b = ms(now);
  if (a === undefined || b === undefined) return undefined;
  return b - a < -DAY_MS ? b - a + 366 * DAY_MS : b - a;
}

/**
 * 로그에서 남기면 안 되는 값을 지운다: 토큰·비밀번호·쿠키, 주소의 질의 값, 위치, 차대번호. 이메일·전화번호 같은 개인정보는 부르는 쪽의 가림이 한다.
 * 모양으로 찾으므로 다 찾지는 못한다: 로그는 지도 옆의 파일에만 두고 지도에 넣거나 올리지 않는다
 */
export const hideTokens = (text: string): string => text
  .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '<토큰>')
  .replace(/\b(bearer|basic)\s+[\w.~+/=-]{6,}/gi, '$1 <토큰>')
  .replace(/^(.*\b(?:set-)?cookie["']?\s*[:=]).+$/gim, '$1 <가림>')
  .replace(/(["']?\b[\w-]*(?:token|passwo?r?d|secret|authorization|api[_-]?key|session[_-]?id|otp|pin(?:code)?)["']?\s*[:=]\s*)(["']?)(?!<|bearer\b|basic\b)[^\s"',;&}<]+/gi, '$1$2<가림>')
  .replace(/([?&][\w.\-[\]%]+=)[^&\s"'<>)\]]+/g, '$1<가림>')
  .replace(/(\b(?:lat|lng|lon|latitude|longitude)["']?\s*[:=]\s*["']?)-?\d+\.\d+/gi, '$1<위치>')
  .replace(/(?<![A-Z0-9])(?=[A-Z0-9]*\d[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-HJ-NPR-Z0-9]{17}(?![A-Z0-9])/g, '<차대번호>')
  .replace(/(?<![\w+/=-])(?=[\w+/=-]*\d)(?=[\w+/=-]*[A-Za-z])[\w+/=-]{32,}/g, '<긴 값>');

/** 로그에만 남은 오류 하나. at 은 이 컴퓨터의 시각 */
export interface LoggedError { at: number; summary: string; detail: string }

/** 같은 오류인가: 번호·주소의 항목은 볼 때마다 다르다 */
export const sameError = (a: string, b: string): boolean => a === b || a.replace(/\d+/g, '0') === b.replace(/\d+/g, '0');

/** 기기의 기록 읽기. 한 번 돌려준 크래시는 다시 주지 않는다(시각이 적힌 것만) */
export class FaultReader {
  private readonly told = new Set<string>();
  private readonly margin: number;
  constructor(private readonly engine: Engine, private readonly platform: GraphPlatform) { this.margin = platform === 'ios' ? IOS_MARGIN_MS : MARGIN_MS; }

  private async read(startedAt: number): Promise<DeviceLogsResult | undefined> {
    if (!this.engine.diagnostics) return undefined;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), READ_TIMEOUT_MS); });
    return Promise.race([this.engine.diagnostics({ sinceMs: Date.now() - startedAt + this.margin }), late]).catch(() => undefined).finally(() => clearTimeout(timer));
  }
  private fresh(log: DeviceLogsResult, before = 0): Array<Fault & { at?: number }> {
    return log.crashes.flatMap(({ kind, at, summary, detail }) => {
      const id = `${at}|${summary}`;
      if (at && this.told.has(id)) return [];
      this.told.add(id);
      const ago = msBefore(at, log.now), all = [detail, log.text && `그때의 앱 로그\n${log.text}`].filter(Boolean).join('\n\n');
      return [{ kind, by: 'record' as const, summary: cut(summary) || '사유가 적히지 않은 크래시', ...(all ? { detail: all } : {}), ...(before && ago !== undefined ? { at: before - ago } : {}) }];
    });
  }
  /** startedAt(ms) 뒤에 새로 생긴 크래시 기록. 읽을 수 없으면 undefined */
  async since(startedAt: number): Promise<Fault[] | undefined> {
    const log = await this.read(startedAt);
    return log && this.fresh(log);
  }
  /** startedAt 뒤의 앱 로그. 없으면 undefined. iPhone 은 앱 로그를 주지 않고, 묻는 데만 몇 초가 든다 */
  async logSince(startedAt: number): Promise<string | undefined> {
    return this.platform === 'ios' ? undefined : (await this.read(startedAt))?.text || undefined;
  }
  /** 그 사이의 크래시와, 로그에만 남은 오류를 난 때와 함께. from 은 그 때가 든 조작의 시작과 끝(로그를 거기만 잘라 준다) */
  async sweep(startedAt: number, span: (at: number) => readonly [from: number, to: number]): Promise<{ faults: Array<Fault & { at?: number }>; errors: LoggedError[] } | undefined> {
    const before = Date.now(), log = await this.read(startedAt);
    if (!log) return undefined;
    const whenOf = (at: string): number | undefined => { const ago = msBefore(at, log.now); return ago === undefined ? undefined : before - ago; };
    const errors = (log.errors ?? []).flatMap(({ at, summary }): LoggedError[] => {
      const when = whenOf(at), id = `${at}|${summary}`;
      if (when === undefined || when < startedAt - this.margin || this.told.has(id)) return [];
      this.told.add(id);
      const [from, to] = span(when);
      let last = when; // 시각이 없는 줄은 앞줄에 이어진 것이다
      return [{ at: when, summary: cut(summary), detail: log.text.split('\n').filter((l) => { last = whenOf(l) ?? last; return last >= from - this.margin && last <= to + this.margin; }).join('\n') }];
    });
    return { faults: this.fresh(log, before), errors };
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

// ---- 빈 화면 ----

/** 그림의 한 점에 드는 바이트가 이보다 많으면 무언가 그려져 있다. 상태 표시줄만 있는 흰 화면은 0.01 안팎이다(PNG) */
const PLAIN_BYTES = 0.02;
/** 제목은 화면 위쪽 이만큼 안에 있다. 그 아래의 글 하나는 '내역이 없습니다' 같은 안내다 */
const TITLE_AREA = 0.2;
/** 화면에 보이는 것이 제목과 뒤로 버튼 말고 없는가 */
export function looksEmpty(view: View): boolean {
  if (view.loading) return false;
  const shown = view.elements.filter((e) => (e.label || e.does.length) && !(e.does.length && e.does.every((d) => d === 'scroll')) && !isBackLabel(e.label));
  const inTitleArea = (e: SeenElement): boolean => { const r = e.node.rect, s = view.root.rect; return !r || !s?.height || r.y - s.y < s.height * TITLE_AREA; };
  return shown.length <= 1 && shown.every((e) => !e.does.length && !e.selected && inTitleArea(e));
}
/** 그림이 단색에 가까운가. PNG 가 아니면 모른다 */
export function looksPlain(png: Uint8Array): boolean | undefined {
  if (png.length < 24 || png[0] !== 0x89 || png[1] !== 0x50) return undefined;
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength), points = v.getUint32(16) * v.getUint32(20);
  return points ? png.length / points < PLAIN_BYTES : undefined;
}
