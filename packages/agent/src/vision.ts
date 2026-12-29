// 화면 그림을 모델에 보낼지(screen-vision 05·06): 언제 필요한지(whyPicture)와 보내도 되는지(takePicture).
// 그림 속 개인정보는 가릴 수 없다 — 모르면 보내지 않는다. 그림은 요청에만 실리고 기록에는 사유와 크기만 남는다.
import type { Engine, Observation, SemanticNode } from '@sinclair/protocol';
import type { StepExecutor } from './executor.ts';
import { prepareImage, type SentImage } from './image.ts';
import { INTERACTIVE_ROLES } from './ledger.ts';
import { foreignPackage } from './incidents.ts';
import { unnamedControls } from './ui-audit.ts';

/** act·탐색 하나에서 모델이 look 을 부를 수 있는 횟수 */
export const LOOK_LIMIT = 3;
/** 이름 있는 조작 대상이 이보다 적으면 트리만으로는 할 일이 보이지 않는 화면(캔버스·웹뷰 틀)으로 본다 */
const FEW_CONTROLS = 2;

export interface VisionOptions {
  /** 그림을 보내도 되는 앱(Android 패키지·iOS 번들 id·웹 origin). 비면 어디서도 보내지 않는다 */
  apps: readonly string[];
  /** 켤 곳. 실행기의 pixels 가 true 면 셋 모두에서, 필요한 턴이 아니라 매 턴 */
  explore?: boolean; act?: boolean; judge?: boolean;
  /** 트리에 없는 대상을 그림의 좌표로 누르는 툴 tap_at(screen-vision 08, 기본 꺼짐). 실수로 눌러도 되는 앱에서만 켠다 — 실제 차·결제가 연결된 앱에서는 켜지 않는다 */
  tapAt?: boolean;
}
export type VisionUse = 'explore' | 'act' | 'judge';
export interface VisionMode { apps: ReadonlySet<string>; always: boolean }

/** 보낸 까닭: 매 턴 설정, 모델의 look, 조작 대상이 거의 없음, 이름 없는 컨트롤, 안전망 거부, 진척 없음·반복 고리, 앞 턴이 좌표 탭(효과가 트리에 안 보인다) */
export type PictureWhy = 'always' | 'look' | 'few-controls' | 'unnamed' | 'guard' | 'stuck' | 'tap-at';
/** 막은 까닭. secret: 테스트에 비밀값, redacted: 글 가림에 걸린 화면, secure-field: 비밀번호 칸, keyboard: 화면 키보드(추천 줄),
 *  app-unknown·app-not-allowed: 허용 목록, moved: 찍는 사이 화면이 바뀜, bad-image: 비었거나 풀 수 없음, capture-failed: 엔진이 찍지 못함 */
export type PictureBlock = 'secret' | 'redacted' | 'secure-field' | 'keyboard' | 'app-unknown' | 'app-not-allowed' | 'moved' | 'bad-image' | 'capture-failed';
export const BLOCK_TEXT: Record<PictureBlock, string> = {
  secret: '비밀값을 쓰는 테스트', redacted: '개인정보가 보이는 화면', 'secure-field': '비밀번호 칸이 보이는 화면', keyboard: '화면 키보드가 떠 있음',
  'app-unknown': '앞 화면 앱을 알 수 없음', 'app-not-allowed': '그림을 허용하지 않은 앱', moved: '찍는 사이 화면이 바뀜', 'bad-image': '그림이 비었거나 읽을 수 없음', 'capture-failed': '화면을 찍지 못함',
};

/** 그림이 필요했던 순간 하나. 보냈으면 크기, 막았으면 까닭. turn 은 0 부터(판정은 0) */
export interface PictureRecord { turn: number; why: PictureWhy[]; sent?: { width: number; height: number; bytes: number }; blocked?: PictureBlock }

export function visionFor(use: VisionUse, executor: StepExecutor, options: VisionOptions | undefined): VisionMode | undefined {
  const always = executor.pixels === true;
  if (!options?.apps.length || !(always || options[use])) return undefined;
  return { apps: new Set(options.apps), always };
}

function* walk(n: SemanticNode): Generator<SemanticNode> { yield n; for (const c of n.children ?? []) yield* walk(c); }

/** 트리만으로 알 수 있는 까닭 */
export function whyFromTree(root: SemanticNode): PictureWhy[] {
  let controls = 0;
  for (const n of walk(root)) if (INTERACTIVE_ROLES.has(n.role) && ++controls >= FEW_CONTROLS) break;
  return [...(controls < FEW_CONTROLS ? ['few-controls' as const] : []), ...(unnamedControls(root).length ? ['unnamed' as const] : [])];
}

/** 트리에서 보이는 막을 까닭 */
function blockOfTree(root: SemanticNode, gate: PictureGate): PictureBlock | undefined {
  for (const n of walk(root)) if (n.states?.secure) return 'secure-field';
  if (JSON.stringify(gate.hideTree(root)) !== JSON.stringify(root)) return 'redacted';
  // 옆 창·알림 창처럼 함께 보이는 다른 앱의 화면
  if (foreignPackage(root, gate.mode.apps)) return 'app-not-allowed';
  return undefined;
}

const EDITABLE = new Set(['textbox', 'searchbox', 'combobox']);
function blockOfForeground(obs: Observation, mode: VisionMode): PictureBlock | undefined {
  const fg = obs.foreground;
  if (!fg?.app) return 'app-unknown';
  if (!mode.apps.has(fg.app)) return 'app-not-allowed';
  // 키보드를 모르는 기기(iOS): 포커스된 입력 칸이 있으면 떠 있는 것으로
  if (fg.keyboardShown ?? [...walk(obs.root)].some((n) => n.states?.focused && EDITABLE.has(n.role))) return 'keyboard';
  return undefined;
}

/** 화면의 뼈대(역할·이름·testId). 초마다 바뀌는 숫자는 지운다 */
const shape = (root: SemanticNode): string => JSON.stringify([...walk(root)].map((n) => [n.role, (n.name ?? '').replace(/\d+/g, '#'), n.testId ?? '', n.children?.length ?? 0]));

export interface PictureGate {
  mode: VisionMode;
  /** 비밀값이 있는 테스트: 그려진 값은 글 가림에 걸리지 않으므로 화면을 보지 않고 막는다 */
  hasSecrets: boolean;
  /** 모델에 가는 글의 가림. 하나라도 바꾸면 그 화면의 그림은 보내지 않는다 */
  hideTree(root: SemanticNode): SemanticNode;
}
export type Picture = { image: SentImage; observed: Observation } | { blocked: PictureBlock };

/** 지금 화면을 찍어 보내도 되는지 본다. before 는 조금 전에 읽은 트리. 통과하면 그림과 짝이 되는 관찰(원본 pixels 포함)을 함께 준다.
 *  signal 의 중단만 던지고, 찍지 못한 것은 막힌 것으로 돌려준다 — 그림이 없어도 글로 계속할 수 있다 */
export async function takePicture(observe: Engine['observe'], before: SemanticNode, gate: PictureGate, signal: AbortSignal): Promise<Picture> {
  if (gate.hasSecrets) return { blocked: 'secret' };
  const early = blockOfTree(before, gate);
  if (early) return { blocked: early };
  let shot: Observation, after: Observation | undefined;
  try {
    shot = await observe({ pixels: true, foreground: true });
    // 그림과 트리가 다른 순간이면 그림 뒤의 트리도 본다: 앞뒤가 같은 화면이어야 그 사이의 그림도 그 화면이다
    if (shot.atomic !== true) after = await observe();
  } catch (err) {
    if (signal.aborted) throw err;
    return { blocked: 'capture-failed' };
  }
  const blocked = blockOfTree(shot.root, gate) ?? (after ? blockOfTree(after.root, gate) : undefined) ?? blockOfForeground(shot, gate.mode);
  if (blocked) return { blocked };
  if (after && new Set([before, shot.root, after.root].map(shape)).size > 1) return { blocked: 'moved' };
  const image = shot.pixels ? prepareImage(shot.pixels, shot.root.rect) : undefined;
  if (!image) return { blocked: 'bad-image' };
  return { image, observed: shot };
}

export const sentRecord = (turn: number, why: PictureWhy[], image: SentImage): PictureRecord => ({ turn, why, sent: { width: image.width, height: image.height, bytes: image.png.byteLength } });

/** 기록용 한 줄: "그림 2턴(look, unnamed), 막힘 1턴(redacted)". 그림이 필요한 적이 없었으면 undefined */
export function pictureSummary(records: readonly PictureRecord[] | undefined): string | undefined {
  if (!records?.length) return undefined;
  const list = (xs: string[]): string => [...new Set(xs)].join(', ');
  const sent = records.filter((r) => r.sent), blocked = records.filter((r) => r.blocked);
  return [
    ...(sent.length ? [`그림 ${sent.length}턴(${list(sent.flatMap((r) => r.why))})`] : []),
    ...(blocked.length ? [`그림 막힘 ${blocked.length}턴(${list(blocked.map((r) => r.blocked!))})`] : []),
  ].join(', ');
}
