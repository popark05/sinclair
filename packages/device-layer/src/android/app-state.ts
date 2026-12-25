// 앱 데이터 지우기와 권한 맞추기(mobai-adoption 05). pm 은 선언하지 않은 권한을 허용하라고 해도 성공(0)으로 끝나(Android 17 실기) 바꾼 뒤 다시 읽어 확인한다.
// 모든 명령은 --user 0: Secure Folder 가 있는 Samsung 은 기본 사용자가 다를 수 있다.
import type { AppPermission, AppPermissions, AppPermissionState } from '@sinclair/protocol';
import { RpcError, RPC_ERRORS } from '../rpc.ts';
import { HELPER_PACKAGE } from './helper-client.ts';

type Shell = (command: string) => Promise<{ output: string; exitCode: number }>;
const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/** 이름 하나가 Android 권한 여럿이다. 버전·앱마다 선언한 것이 달라 선언한 것만 맞춘다 */
const NAMES: Record<AppPermission, readonly string[]> = {
  camera: ['CAMERA'], microphone: ['RECORD_AUDIO'], location: ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION'],
  contacts: ['READ_CONTACTS', 'WRITE_CONTACTS'], calendar: ['READ_CALENDAR', 'WRITE_CALENDAR'],
  photos: ['READ_MEDIA_IMAGES', 'READ_MEDIA_VIDEO', 'READ_MEDIA_VISUAL_USER_SELECTED', 'READ_EXTERNAL_STORAGE'],
  bluetooth: ['BLUETOOTH_SCAN', 'BLUETOOTH_CONNECT'], notifications: ['POST_NOTIFICATIONS'], phone: ['READ_PHONE_STATE', 'CALL_PHONE'],
};

export async function clearAndroidApp(sh: Shell, appId: string): Promise<void> {
  // 헬퍼를 지우면 접근성 권한까지 사라져 이 기기를 더 조작할 수 없다
  if (appId === HELPER_PACKAGE) throw new RpcError(RPC_ERRORS.invalidParams, 'Sinclair 헬퍼의 데이터는 지울 수 없음');
  const r = await sh(`pm clear --user 0 ${quote(appId)}`);
  if (r.exitCode !== 0 || !/^Success/m.test(r.output)) throw new RpcError(RPC_ERRORS.internal, `앱 데이터를 지우지 못함(${appId}): ${r.output.trim() || '설치되지 않은 앱일 수 있음'}`);
}

/** dumpsys package → 선언한 권한과 사용자 0 의 지금 상태 */
export function parsePermissions(dump: string): { declared: Set<string>; granted: Map<string, { granted: boolean; flags: string[] }> } {
  const declared = new Set<string>();
  const granted = new Map<string, { granted: boolean; flags: string[] }>();
  let section = '', user = '';
  for (const line of dump.split('\n')) {
    const head = /^\s*(requested|install|runtime|declared) permissions:\s*$/.exec(line);
    if (head) { section = head[1]!; continue; }
    const u = /^\s*User (\d+):/.exec(line);
    if (u) { user = u[1]!; section = ''; continue; }
    const p = /^\s*(android\.permission\.\w+)(?:: (?:restricted=\w+|granted=(true|false)(?:, flags=\[([^\]]*)\])?))?/.exec(line);
    if (!p) { if (/^\s*\S.*:\s*$/.test(line)) section = ''; continue; }
    if (section === 'requested') declared.add(p[1]!);
    else if (section === 'runtime' && user === '0' && p[2]) granted.set(p[1]!, { granted: p[2] === 'true', flags: (p[3] ?? '').split('|').map((f) => f.trim()).filter(Boolean) });
  }
  return { declared, granted };
}

const matches = (now: { granted: boolean; flags: string[] } | undefined, want: AppPermissionState): boolean =>
  want === 'allow' ? now?.granted === true : now?.granted !== true && (now?.flags.includes('USER_FIXED') ?? false) === (want === 'deny');

export async function setAndroidPermissions(sh: Shell, appId: string, permissions: AppPermissions): Promise<void> {
  const read = async () => parsePermissions((await sh(`dumpsys package ${quote(appId)}`)).output);
  const { declared } = await read();
  const wanted = Object.entries(permissions).flatMap(([name, state]) => {
    const own = NAMES[name as AppPermission].map((n) => `android.permission.${n}`).filter((n) => declared.has(n));
    // 하나라도 못 맞추면 시작하기 전에 거부한다: 반만 맞춘 상태로 테스트가 돌지 않게
    if (!own.length) throw new RpcError(RPC_ERRORS.invalidParams, `앱 ${appId} 이(가) ${name} 권한을 선언하지 않음(또는 설치되지 않음)`);
    return own.map((permission) => ({ name, permission, state }));
  });
  for (const { permission, state } of wanted) {
    const on = `--user 0 ${quote(appId)} ${permission}`;
    // 사람이 전에 고른 흔적(user-set·user-fixed)이 남으면 'ask' 에서도 창이 뜨지 않거나 '다시 묻지 않음' 이 된다
    const commands = state === 'allow' ? [`pm grant ${on}`]
      : [`pm revoke ${on}`, ...(state === 'deny' ? [`pm set-permission-flags ${on} user-set user-fixed`] : [`pm clear-permission-flags ${on} user-set user-fixed`])];
    for (const c of commands) {
      const r = await sh(c);
      if (r.exitCode !== 0) throw new RpcError(RPC_ERRORS.internal, `권한을 바꾸지 못함(${permission}): ${r.output.trim().split('\n').find((l) => /Exception|Error|not/.test(l)) ?? `종료 코드 ${r.exitCode}`}`);
    }
  }
  const { granted } = await read();
  const wrong = wanted.filter((w) => !matches(granted.get(w.permission), w.state));
  if (wrong.length) throw new RpcError(RPC_ERRORS.internal, `권한이 바뀌지 않음(${appId}): ${wrong.map((w) => `${w.name}=${w.state}`).join(', ')}`);
}
