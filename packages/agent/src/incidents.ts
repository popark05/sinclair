// Incident 감지·복구 규칙표: 목표와 무관하게 끼어드는 화면(권한 요청·앱 오류 다이얼로그·런처로 튕김)을 트리 특징으로 알아보고 결정적 복구를 고른다.
// 감지는 Android resource-id(testId, "패키지:id/이름") 에 기댄다 — 문구는 언어·제조사마다 달라 보조로만 쓴다.
// 키보드·같은 호출의 연속 실패는 화면이 아니라 액션 결과로 알 수 있어 루프(loop.ts)가 다룬다.
import { describeSystemAlert, systemAlertOf, type SemanticNode } from '@sinclair/protocol';

export type IncidentKind = 'permission' | 'app-error' | 'system-alert' | 'popup' | 'left-app' | 'keyboard' | 'action-failed';
export type IncidentRecovery =
  | { kind: 'tap'; ref: string; label: string }
  | { kind: 'tap-then-reopen'; ref: string; label: string }
  | { kind: 'reopen' }
  | { kind: 'dismiss-keyboard' };
export interface Incident {
  kind: IncidentKind;
  /** 같은 상황이면 같은 값(되풀이 = 루프 감지) */
  signature: string;
  /** 모델·기록용 한 줄 */
  summary: string;
  /** 결정적 복구. 없으면 모델에게 알리고 한 번 묻는다 */
  recovery?: IncidentRecovery;
}
export interface IncidentPolicy {
  /** 권한 요청에 누를 버튼. 기본 allow("앱 사용 중에만 허용", 없으면 "허용"): 기능 테스트가 카메라·위치 권한 때문에 막히지 않게 */
  permission?: 'allow' | 'deny';
}
export interface IncidentContext { appPackage?: string; policy?: IncidentPolicy }

const PERMISSION_PACKAGES = new Set(['com.android.permissioncontroller', 'com.google.android.permissioncontroller', 'com.android.packageinstaller']);
const LAUNCHERS = new Set(['com.sec.android.app.launcher', 'com.google.android.apps.nexuslauncher', 'com.android.launcher3', 'com.android.launcher', 'com.miui.home', 'com.huawei.android.launcher', 'com.oppo.launcher']);
/** 시스템 창(다이얼로그 틀·상태 표시줄)은 앱이 바뀐 것으로 치지 않는다 */
const SYSTEM_PACKAGES = new Set(['android', 'com.android.systemui']);
/** 권한 버튼: 앞의 것부터. "이번만 허용" 은 다음 실행에 다시 물어 테스트가 매번 달라지므로 고르지 않는다 */
const ALLOW_IDS = ['permission_allow_foreground_only_button', 'permission_allow_button', 'permission_allow_always_button', 'permission_allow_all_button'];
const DENY_IDS = ['permission_deny_button', 'permission_deny_and_dont_ask_again_button'];
const ALLOW_NAMES = ['앱 사용 중에만 허용', '허용', 'while using the app', 'allow'];
const DENY_NAMES = ['허용 안함', '거부', "don't allow", 'deny'];

function* nodes(n: SemanticNode): Generator<SemanticNode> {
  yield n;
  for (const c of n.children ?? []) yield* nodes(c);
}
const pkgOf = (testId: string | undefined): string | undefined => (testId && testId.includes(':id/') ? testId.slice(0, testId.indexOf(':id/')) : undefined);
const idOf = (testId: string | undefined): string | undefined => (testId && testId.includes(':id/') ? testId.slice(testId.indexOf(':id/') + 4) : undefined);
const labelOf = (n: SemanticNode): string => n.name ?? n.text ?? '';

/** 화면의 resource-id 패키지 중 가장 많은 것(시스템 창 제외). resource-id 가 없으면 undefined(웹·iOS 등 — 패키지로 판단하지 않는다) */
export function packageOf(root: SemanticNode): string | undefined {
  const count = new Map<string, number>();
  for (const n of nodes(root)) { const p = pkgOf(n.testId); if (p && !SYSTEM_PACKAGES.has(p)) count.set(p, (count.get(p) ?? 0) + 1); }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** 화면에 섞여 보이는, 목록에 없는 앱(resource-id 패키지). 틀 자원('android')은 앱이 아니다 — 상태 표시줄·알림 창(systemui)은 다른 앱으로 친다 */
export function foreignPackage(root: SemanticNode, allowed: ReadonlySet<string>): string | undefined {
  for (const n of nodes(root)) { const p = pkgOf(n.testId); if (p && p !== 'android' && !allowed.has(p)) return p; }
  return undefined;
}

function pick(all: SemanticNode[], ids: string[], names: string[]): SemanticNode | undefined {
  for (const id of ids) { const n = all.find((x) => idOf(x.testId) === id); if (n) return n; }
  for (const name of names) { const n = all.find((x) => labelOf(x).toLowerCase() === name); if (n) return n; }
  return undefined;
}
const sig = (kind: string, all: SemanticNode[]): string => `${kind}:${all.map((n) => n.testId ?? '').filter(Boolean).sort().join(',')}`;

/** 누르거나 기다릴 것이 없는 역할. 이것뿐이면 읽기만 하는 창이다(진행 표시 slider 는 넣지 않는다 — 처리 중 창) */
const PASSIVE = new Set(['group', 'view', 'text', 'image', 'root']);
/**
 * 화면을 가린 작은 글자 창(도움말 말풍선). 모달 창이 떠 있는 동안 Android 는 뒤 화면을 접근성 창 목록에서 빼서, 화면은 멀쩡한데 트리에는 이 글자만 남는다
 * (실기 SM-F936N, Kia 북미 QA판 홈). 스스로 닫지 않는다: 글자만 있는 '처리 중' 창이면 뒤로 가기가 그 일을 취소할 수 있다.
 */
function popupText(root: SemanticNode, all: SemanticNode[]): string | undefined {
  if (!root.rect || root.rect.x <= 0 || root.rect.y <= 0 || root.rect.width <= 0 || root.rect.height <= 0) return undefined;
  if (!all.every((n) => PASSIVE.has(n.role))) return undefined;
  return all.map(labelOf).filter((s) => s.trim()).join(' ').slice(0, 80) || undefined;
}

export function detectIncident(root: SemanticNode, ctx: IncidentContext): Incident | undefined {
  const all = [...nodes(root)];
  // iOS 시스템 알림창: 결정적 복구가 없다. 권한인지 업데이트인지 문구로만 알 수 있고, 잘못 누르면 기기가 바뀐다("지금 설치")
  const alert = systemAlertOf(root);
  if (alert) { const what = describeSystemAlert(alert); return { kind: 'system-alert', signature: `system-alert:${what}`, summary: `시스템 알림창 ${what} 이 앱을 가림. 목표가 시키지 않는 한 기기를 바꾸는 버튼(설치·업데이트·재시동)은 누르지 말고 나중에·취소·닫기로 치운다. 치울 버튼이 없으면 blocked` }; }
  // 권한 요청: 시스템 권한 창의 패키지
  const permissionNodes = all.filter((n) => PERMISSION_PACKAGES.has(pkgOf(n.testId) ?? ''));
  if (permissionNodes.length) {
    const allow = (ctx.policy?.permission ?? 'allow') === 'allow';
    // 버튼은 시스템 권한 창의 노드에서만 고른다: 앱의 안내 화면이 같은 id·같은 문구("허용")를 써도 누르지 않게
    const button = allow ? pick(permissionNodes, ALLOW_IDS, ALLOW_NAMES) : pick(permissionNodes, DENY_IDS, DENY_NAMES);
    const message = permissionNodes.find((n) => idOf(n.testId) === 'permission_message');
    return {
      // 권한마다(카메라·마이크) 다른 창으로 센다: 버튼 id 는 같고 문구만 다르다
      kind: 'permission', signature: `${sig('permission', all)}|${message ? labelOf(message) : ''}`, summary: `권한 요청${message ? ` "${labelOf(message)}"` : ''}`,
      ...(button ? { recovery: { kind: 'tap' as const, ref: button.ref, label: labelOf(button) } } : {}),
    };
  }
  // 앱 오류 다이얼로그(android:id/aerr_*). android:id/button1 만 쓰는 다른 시스템 창(USB 디버깅·배터리)은 앱 자신의 다이얼로그와 구별되지 않아 감지하지 않는다
  // 앱 오류 다이얼로그(android:id/aerr_*): 응답 없음(ANR)은 대기, 충돌은 닫고 앱을 다시 연다
  const aerr = all.filter((n) => pkgOf(n.testId) === 'android' && idOf(n.testId)?.startsWith('aerr_'));
  if (aerr.length) {
    const title = all.find((n) => idOf(n.testId) === 'alertTitle');
    const wait = aerr.find((n) => idOf(n.testId) === 'aerr_wait');
    const close = aerr.find((n) => idOf(n.testId) === 'aerr_close');
    const restart = aerr.find((n) => idOf(n.testId) === 'aerr_restart'); // "앱 다시 열기": 시스템이 다시 띄운다
    const recovery: IncidentRecovery | undefined = wait ? { kind: 'tap', ref: wait.ref, label: labelOf(wait) } : close ? { kind: 'tap-then-reopen', ref: close.ref, label: labelOf(close) } : restart ? { kind: 'tap', ref: restart.ref, label: labelOf(restart) } : undefined;
    return { kind: 'app-error', signature: sig('app-error', aerr), summary: `앱 오류${title ? ` "${labelOf(title)}"` : ''}`, ...(recovery ? { recovery } : {}) };
  }
  const popup = popupText(root, all);
  if (popup) return { kind: 'popup', signature: `popup:${popup}`, summary: `작은 창 "${popup}" 이 화면을 가림 — 뒤 화면은 이 창이 떠 있는 동안 트리에 보이지 않는다(사라진 것이 아니다). 도움말·안내면 back 으로 닫아라. 처리 중이라는 글이면 back 이 그 일을 취소할 수 있다` };
  // 앱을 벗어남: 런처면 확실히 튕긴 것이라 다시 연다. 다른 앱(브라우저 로그인·공유 시트)은 목표의 일부일 수 있어 모델에게 알리기만
  const pkg = packageOf(root);
  if (ctx.appPackage && pkg && pkg !== ctx.appPackage) {
    if (LAUNCHERS.has(pkg)) return { kind: 'left-app', signature: `left-app:${pkg}`, summary: `앱을 벗어나 홈 화면(${pkg})`, recovery: { kind: 'reopen' } };
    return { kind: 'left-app', signature: `left-app:${pkg}`, summary: `다른 앱(${pkg})으로 넘어감 — 목표에 필요한 이동이 아니면 돌아가라` };
  }
  return undefined;
}

/** act 시작 때의 앱 패키지: 권한 창·런처·시스템 창이면 모른다고 본다 */
/** 홈 화면 런처 패키지인가(앱이 아니다 — iOS 러너가 springboard 를 앱 없음으로 돌려주는 것과 같게) */
export const isLauncherPackage = (pkg: string): boolean => LAUNCHERS.has(pkg);

/** 웹의 앱(spec 0004): 위치가 http(s) URL 이면 origin(경로·질의 제외), file: 이면 그 파일 경로. 아니면 undefined */
export function webOriginOf(location: string | undefined): string | undefined {
  if (!location) return undefined;
  try {
    const u = new URL(location);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin;
    if (u.protocol === 'file:') return `file://${u.pathname}`;
  } catch { /* URL 이 아님(모바일 화면 식별자) */ }
  return undefined;
}

/** 관찰의 앱: 웹은 location 의 origin, 모바일은 트리의 패키지(appPackageOf). 녹화 키·시작 앱이 이 규칙 하나를 쓴다 */
export function appOf(observation: { root: SemanticNode; location?: string | undefined }): string | undefined {
  return webOriginOf(observation.location) ?? appPackageOf(observation.root);
}

export function appPackageOf(root: SemanticNode): string | undefined {
  const p = packageOf(root);
  return p && !PERMISSION_PACKAGES.has(p) && !LAUNCHERS.has(p) ? p : undefined;
}
