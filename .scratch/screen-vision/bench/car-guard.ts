// 실제 차가 연결된 앱에서 쓰는 안전장치: 기기로 가는 입력을 마지막에 한 번 더 본다. 모델·스크립트가 무엇을 고르든 여기서 막힌다.
// 막는 것: 원격제어·위치·계정·돈·연락에 닿는 글자가 든 대상, 이름을 알 수 없는 대상, 화면을 못 읽을 때, URL·앱 데이터·권한 바꾸기.
import type { DeviceBackend } from '../../../packages/device-layer/src/index.ts';
import { RPC_ERRORS, RpcError } from '../../../packages/device-layer/src/index.ts';
import type { SemanticNode } from '../../../packages/protocol/src/index.ts';

const FORBIDDEN = /지도|위치|주소|길 ?찾기|경로|프로필|켜기|끄기|잠금|시동|공조|비상등|경적|창문|트렁크|테일게이트|발레|원격|디지털 ?키|충전 ?(시작|중지|예약)|제어|마이페이지|로그아웃|탈퇴|삭제|초기화|해지|저장|등록|변경|수정|신청|예약|결제|구매|주문|장바구니|담기|전화|통화|080-|보내기|전송|공유|동의|확인|완료|제출|상담|문의하기|다운로드|설치|PRODUCTION|ADMIN|Admin|^Server$/; // 뒤의 넷: 앱을 켤 때 잠깐 보이는 QA판 관리자 화면(서버 고르기로 보임)
/** 북미판(영어 화면)의 같은 말. 낱말 경계로 본다("Recall" 은 전화가 아니다) */
const FORBIDDEN_EN = /\b(roadside|assistance|stolen|report|request|emergency|sos|911|dealer|map|location|address|directions|route|navigate|profile|my ?page|account|lock|unlock|start|stop|turn (on|off)|climate|hazard|horn|lights? (on|off)|windows?|trunk|tailgate|valet|remote|digital key|charge now|control|log ?out|sign ?out|delete|remove|reset|erase|cancel|save|register|enroll|edit|change|update|apply|schedule|reserve|book|appointment|pay|payment|subscribe|subscription|purchase|buy|order|cart|checkout|call|phone|text us|chat|contact|send|share|agree|accept|confirm|ok|yes|done|submit|download|install|stage|staging|prod(uction)?|admin)\b/i;
/** 차 제어 줄이 있는 화면에서만 막는 짧은 말(다른 화면의 '닫기' 는 창 닫기다) */
const CAR_ROW = /^(열기|닫기)$/;
const GROUPS = new Set(['group', 'view', 'list', 'scrollable', 'webview', 'root']);
/** 검색 칸의 바뀌는 안내 글("e하이패스 신청을 검색해 보세요") */
const SEARCH_HINT = /검색해 ?보세요$/;
const label = (n: SemanticNode): string => [n.name, n.text, n.value].filter(Boolean).join(' ');
const all = (n: SemanticNode): SemanticNode[] => [n, ...(n.children ?? []).flatMap(all)];

/** 이 점을 눌러도 되는가. 안 되면 이유. allow: 차 조작 과제에서만 — 가장 안쪽 버튼의 글자 전체("Hazard Lights Turn On")가 맞으면 금지어를 보지 않는다 */
export function refuses(root: SemanticNode, x: number, y: number, needName = true, allow?: RegExp): string | undefined {
  const nodes = all(root), screen = (root.rect?.width ?? 0) * (root.rect?.height ?? 0);
  if (!screen || nodes.length < 5) return '화면을 읽지 못함';
  const carRow = nodes.some((n) => /잠금/.test(label(n)));
  const under = nodes.filter((n) => n.rect && n !== root && n.rect.width * n.rect.height < screen / 4
    && x >= n.rect.x && x < n.rect.x + n.rect.width && y >= n.rect.y && y < n.rect.y + n.rect.height);
  const inner = under.filter((n) => !GROUPS.has(n.role) && n.role !== 'text').at(-1);
  if (allow && inner && allow.test(all(inner).map(label).filter((s) => s.trim()).join(' '))) return undefined;
  // 누를 수 있는 노드는 그 안의 글자 모두, 묶음은 자기 글자만(탭 바 전체가 '제어' 때문에 막히지 않게)
  const words = under.flatMap((n) => (GROUPS.has(n.role) ? [label(n)] : all(n).map(label))).filter((s) => s.trim() && !SEARCH_HINT.test(s));
  const bad = words.find((w) => FORBIDDEN.test(w) || FORBIDDEN_EN.test(w) || (carRow && CAR_ROW.test(w.trim())));
  if (bad) return `막은 말: ${bad.slice(0, 20)}`;
  if (needName && !words.length) return '이름을 알 수 없는 대상';
  return undefined;
}

export function guarded(backend: DeviceBackend, log: (s: string) => void = (s) => console.error('차 안전장치:', s), allow?: RegExp): DeviceBackend {
  const deny = (why: string): never => { log(why); throw new RpcError(RPC_ERRORS.invalidParams, `안전장치가 막음(${why}). 이 대상은 쓸 수 없다`); };
  // 화면이 늦게 바뀌어 버튼이 그 자리로 들어올 수 있다: 간격을 두고 두 번 본다
  const check = async (id: string, x: number, y: number, needName = true): Promise<void> => {
    for (let i = 0; i < 2; i++) {
      if (i) await new Promise((r) => setTimeout(r, 150));
      const why = refuses(await backend.dumpUi(id), x, y, needName, allow); if (why) deny(why);
    }
  };
  const over: Partial<DeviceBackend> = {
    tap: async (id, p) => { await check(id, p.x, p.y); await backend.tap(id, p); },
    longPress: async () => deny('길게 누르기'),
    swipe: async (id, a, b, ms, hold) => { await check(id, a.x, a.y, false); await backend.swipe(id, a, b, ms, hold); },
    keys: async (id, keys) => {
      if (keys.some((k) => /enter/i.test(k)) && !all(await backend.dumpUi(id)).some((n) => n.role === 'textbox' && n.states?.focused)) deny('입력 칸 밖의 Enter');
      await backend.keys(id, keys);
    },
    openUrl: async () => deny('URL 열기'),
    clearApp: async () => deny('앱 데이터 지우기'),
    setPermissions: async () => deny('권한 바꾸기'),
  };
  return new Proxy({} as DeviceBackend, {
    has: (_, k) => k in backend,
    get: (_, k) => { const v = over[k as keyof DeviceBackend] ?? backend[k as keyof DeviceBackend]; return typeof v === 'function' ? v.bind(k in over ? over : backend) : v; },
  });
}
