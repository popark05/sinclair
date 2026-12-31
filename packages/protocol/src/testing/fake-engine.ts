// 메모리 SemanticNode 트리로 동작하는 Engine. 러너·엔진 테스트의 기준 구현이며 계약 스위트를 통과한다.
import { CHECKABLE_ROLES, EngineError, findNodeByRef, isChecked, locateInTree, NODE_ACTIONS, parseScrollArg, redactTree, type Engine, type LocatorQuery, type NodeAction, type Observation, type ObserveOptions, type SemanticNode } from '../engine.ts';
import type { AppPermissions } from '../device-rpc.ts';

export interface FakeEngineOptions {
  root: SemanticNode;
  /** tap 된 노드에 대한 화면 반응. 새 루트를 돌려주면 화면이 바뀐다. */
  onTap?: (node: SemanticNode, engine: FakeEngine) => SemanticNode | void;
  /** scroll 에 대한 화면 반응(목록이 밀리는 화면·지연 로딩 흉내). arg 는 엔진이 받은 그대로 */
  onScroll?: (node: SemanticNode, arg: string | undefined, engine: FakeEngine) => SemanticNode | void;
  /** session.open(target) 이 띄우는 화면(앱 id → 시작 화면). 없는 target 은 root 로 돌아간다. */
  screens?: Record<string, SemanticNode>;
  /** session.home() 이 보이는 화면. 없으면 빈 홈 화면 */
  homeScreen?: SemanticNode;
}

const clone = <T>(v: T): T => structuredClone(v);

/** FakeEngine 이 지원하는 액션. drag 는 메모리 트리에 의미가 없어 빼며, 그래서 계약 스위트의 unsupported-action 케이스가 실제로 돈다. */
const FAKE_ACTIONS: readonly NodeAction[] = NODE_ACTIONS.filter((a) => a !== 'drag');

export class FakeEngine implements Engine {
  readonly name = 'fake';
  readonly spiVersion = 1;
  readonly actions: readonly NodeAction[] = FAKE_ACTIONS;
  /** 수행된 액션 기록(테스트 검증용). performAt 은 ref 대신 좌표 `@x,y` 로 기록한다. */
  readonly performed: Array<{ ref: string; action: string; arg?: string }> = [];
  readonly typed: string[] = [];
  readonly pressed: string[] = [];
  /** locate 호출 횟수(locator 가 lazy 인지·재조회하는지 검증용). */
  locateCalls = 0;
  /** 멈춘 그림(pixels + still)을 요청받은 횟수(스크린샷 비교 검증용) */
  stillCalls = 0;
  /** session 호출 순서(러너가 테스트마다 open 하고 실패 뒤 restart 하는지 검증용). */
  readonly sessionCalls: string[] = [];
  /** 화면 키보드가 떠 있는가(type 하면 true, dismiss 하면 false). 테스트가 직접 바꿔도 된다 */
  keyboardShown = false;
  private root: SemanticNode;
  private closed = false;
  private sessionTarget: string | undefined;

  constructor(private readonly options: FakeEngineOptions) {
    this.root = clone(options.root);
  }

  /** 화면을 통째로 바꾼다(나중에 나타나는 요소·활성화 같은 시간 의존 시나리오용). */
  setRoot(root: SemanticNode): void {
    this.root = clone(root);
  }

  private assertOpen(): void {
    if (this.closed) throw new EngineError('engine-closed', 'FakeEngine 은 dispose 됐다');
  }

  /** 지금 보이는 트리. 티켓 03 의 "나중에 나타나는 요소" 시나리오가 필요해지면 여기서 가지치기한다. */
  private visibleRoot(): SemanticNode {
    return this.root;
  }

  async observe(opts?: ObserveOptions): Promise<Observation> {
    this.assertOpen();
    if (opts?.pixels && opts.still) this.stillCalls++;
    return {
      root: redactTree(clone(this.visibleRoot())),
      ...(this.sessionTarget ? { location: this.sessionTarget } : {}),
      // 페이크의 픽셀: PNG 시그니처만. 아티팩트 저장 경로 검증용
      ...(opts?.pixels ? { pixels: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), atomic: true } : {}),
      ...(opts?.foreground ? { foreground: { ...(this.sessionTarget ? { app: this.sessionTarget } : {}), keyboardShown: false } } : {}),
    };
  }

  async locate(query: LocatorQuery): Promise<SemanticNode[]> {
    this.assertOpen();
    this.locateCalls++;
    return locateInTree(this.visibleRoot(), query);
  }

  async perform(ref: string, action: NodeAction, arg?: string): Promise<void> {
    this.assertOpen();
    if (!this.actions.includes(action)) throw new EngineError('unsupported-action', `지원하지 않는 액션: ${action}`);
    // 판정은 "지금 보이는" 트리로, 변경은 원본 트리에. 둘은 ref 로 대응한다.
    const node = findNodeByRef(this.visibleRoot(), ref);
    if (!node) throw new EngineError('not-found', `ref 가 현재 화면에 없음: ${ref}`, { ref });
    if (node.states?.disabled) throw new EngineError('not-actionable', `비활성 노드: ${ref}`, { ref });
    const live = findNodeByRef(this.root, ref)!;
    this.performed.push(arg === undefined ? { ref, action } : { ref, action, arg });
    switch (action) {
      case 'type': {
        if (!['textbox', 'searchbox', 'combobox'].includes(node.role)) throw new EngineError('not-actionable', `편집할 수 없는 노드: ${ref} (${node.role})`, { ref });
        live.value = (live.value ?? '') + (arg ?? '');
        this.keyboardShown = true; // 입력 칸에 쓰면 키보드가 뜬다
        return;
      }
      case 'clear': {
        if (!['textbox', 'searchbox', 'combobox'].includes(node.role)) throw new EngineError('not-actionable', `편집할 수 없는 노드: ${ref} (${node.role})`, { ref });
        delete live.value;
        this.keyboardShown = true;
        return;
      }
      case 'check':
      case 'uncheck': {
        if (!CHECKABLE_ROLES.has(node.role) || (action === 'uncheck' && node.role === 'radio' && isChecked(node))) throw new EngineError('not-actionable', `체크할 수 없는 노드: ${ref} (${node.role})`, { ref });
        live.states = { ...live.states, checked: action === 'check' };
        return;
      }
      case 'select': {
        if (node.role !== 'combobox') throw new EngineError('not-actionable', `선택할 수 없는 노드: ${ref} (${node.role})`, { ref });
        if (arg === undefined) delete live.value; else live.value = arg;
        return;
      }
      case 'tap':
      case 'double_tap':
      case 'long_press': {
        const next = this.options.onTap?.(clone(live), this);
        if (next) this.root = clone(next);
        return;
      }
      case 'scroll': {
        if (!parseScrollArg(arg)) throw new EngineError('not-actionable', `모르는 scroll 방향: ${arg}`, { ref, arg });
        const next = this.options.onScroll?.(clone(live), arg, this);
        if (next) this.root = clone(next);
        return;
      }
      default:
        return; // press/drag/scroll_to: 화면 변화 없음
    }
  }

  async performAt(x: number, y: number, action: 'tap' | 'long_press' | 'drag_to'): Promise<void> {
    this.assertOpen();
    this.performed.push({ ref: `@${x},${y}`, action });
    if (action !== 'tap') return;
    let hit: SemanticNode | undefined;
    const visit = (n: SemanticNode): void => { const r = n.rect; if (r && x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height) hit = n; for (const c of n.children ?? []) visit(c); };
    visit(this.visibleRoot());
    const next = hit && this.options.onTap?.(clone(hit), this);
    if (next) this.root = clone(next);
  }

  readonly keyboard = {
    type: async (text: string): Promise<void> => { this.assertOpen(); this.typed.push(text); },
    press: async (key: string): Promise<void> => { this.assertOpen(); this.pressed.push(key); },
    dismiss: async (): Promise<void> => { this.assertOpen(); this.keyboardShown = false; },
    shown: async (): Promise<boolean> => { this.assertOpen(); return this.keyboardShown; },
  };

  private screenFor(target: string | undefined): SemanticNode {
    return clone((target && this.options.screens?.[target]) || this.options.root);
  }

  readonly session = {
    open: async (target?: string): Promise<void> => { this.assertOpen(); this.sessionCalls.push('open'); this.sessionTarget = target; this.root = this.screenFor(target); },
    back: async (): Promise<void> => { this.assertOpen(); this.sessionCalls.push('back'); this.root = this.screenFor(this.sessionTarget); },
    home: async (): Promise<void> => { this.assertOpen(); this.sessionCalls.push('home'); this.root = clone(this.options.homeScreen ?? { ref: '@home', role: 'root' }); },
    restart: async (target?: string): Promise<void> => { this.assertOpen(); this.sessionCalls.push('restart'); if (target !== undefined) this.sessionTarget = target; this.root = this.screenFor(this.sessionTarget); },
    openUrl: async (url: string): Promise<void> => {
      this.assertOpen();
      if (!/^[a-z][\w+.-]*:/i.test(url)) throw new EngineError('unsupported-action', `스킴이 없는 URL: ${url}`);
      this.sessionCalls.push(`openUrl ${url}`); this.sessionTarget = url; this.root = this.screenFor(url);
    },
    setPermissions: async (permissions: AppPermissions, target?: string): Promise<void> => {
      this.assertOpen(); this.sessionCalls.push(`setPermissions ${JSON.stringify(permissions)}`);
      if (target !== undefined) this.sessionTarget = target;
      this.root = this.screenFor(this.sessionTarget);
    },
    reset: async (target?: string, options?: { permissions?: AppPermissions }): Promise<void> => { this.assertOpen(); this.sessionCalls.push(`reset${options?.permissions ? ` ${JSON.stringify(options.permissions)}` : ''}`); if (target !== undefined) this.sessionTarget = target; this.root = this.screenFor(this.sessionTarget); },
  };

  async dispose(): Promise<void> {
    this.closed = true;
  }
}

/** session.open 이 device-unavailable 을 내는 엔진(기기가 빠진 상황). 러너·에이전트 테스트가 같이 쓴다 */
export function withDeviceUnavailable<E extends Engine>(engine: E): E {
  return Object.create(engine, { session: { value: { ...engine.session, open: async () => { throw new EngineError('device-unavailable', '기기 없음'); } } } }) as E;
}
