// 앱 데이터·권한 사전 상태(mobai-adoption 05). pm 이 실제로 바꾸지 않고도 0 으로 끝나는 것까지 흉내 낸다(Android 17 실기).
import { describe, it, expect } from 'vitest';
import type { AppPermissions } from '@sinclair/protocol';
import { clearAndroidApp, parsePermissions, setAndroidPermissions } from '../src/android/app-state.ts';

const APP = 'com.shop';
const P = 'android.permission.';
function phone(declared: string[], state: Record<string, { granted: boolean; flags: string[] }> = {}, o: { stuck?: boolean } = {}) {
  const sent: string[] = [];
  const dump = () => ['Packages:', '  Package [com.shop] (abc):', '    requested permissions:', ...declared.map((d) => `      ${P}${d}${d === 'READ_EXTERNAL_STORAGE' ? ': restricted=true' : ''}`),
    '    install permissions:', `      ${P}INTERNET: granted=true`, '    User 0: ceDataInode=1 installed=true', '      gids=[3003]', '      runtime permissions:',
    ...Object.entries(state).map(([k, v]) => `        ${P}${k}: granted=${v.granted}, flags=[ ${v.flags.join('|')}]`),
    '    User 150: ceDataInode=2 installed=true', '      runtime permissions:', `        ${P}CAMERA: granted=true, flags=[ ]`, ''].join('\n');
  const sh = async (c: string) => {
    if (c.startsWith('dumpsys')) return { output: dump(), exitCode: 0 };
    sent.push(c);
    const m = /^pm (grant|revoke|set-permission-flags|clear-permission-flags) --user 0 'com\.shop' android\.permission\.(\w+)/.exec(c);
    if (m && !o.stuck) {
      const s = (state[m[2]!] ??= { granted: false, flags: [] });
      if (m[1] === 'grant') s.granted = true;
      if (m[1] === 'revoke') s.granted = false;
      if (m[1] === 'set-permission-flags') s.flags = ['USER_SET', 'USER_FIXED'];
      if (m[1] === 'clear-permission-flags') s.flags = [];
    }
    return { output: '', exitCode: 0 };
  };
  return { sh, sent, state };
}

describe('setAndroidPermissions', () => {
  it('허용·거부(다시 묻지 않음)·처음처럼. 앱이 선언한 것만 맞춘다', async () => {
    const p = phone(['CAMERA', 'ACCESS_COARSE_LOCATION', 'RECORD_AUDIO'], { RECORD_AUDIO: { granted: true, flags: ['USER_SET', 'USER_FIXED'] } });
    await setAndroidPermissions(p.sh, APP, { camera: 'allow', location: 'deny', microphone: 'ask' });
    expect(p.state).toEqual({ CAMERA: { granted: true, flags: [] }, ACCESS_COARSE_LOCATION: { granted: false, flags: ['USER_SET', 'USER_FIXED'] }, RECORD_AUDIO: { granted: false, flags: [] } });
    expect(p.sent.some((c) => c.includes('ACCESS_FINE_LOCATION'))).toBe(false);
  });

  it('선언하지 않은 권한이 하나라도 있으면 아무것도 바꾸지 않고 거부한다', async () => {
    const p = phone(['CAMERA']);
    await expect(setAndroidPermissions(p.sh, APP, { camera: 'allow', contacts: 'allow' })).rejects.toMatchObject({ code: -32602, message: expect.stringContaining('contacts') });
    expect(p.sent).toEqual([]);
  });

  it('pm 이 성공이라 해도 실제로 바뀌지 않았으면 실패다', async () => {
    for (const permissions of [{ camera: 'allow' }, { camera: 'deny' }] satisfies AppPermissions[]) {
      await expect(setAndroidPermissions(phone(['CAMERA'], {}, { stuck: true }).sh, APP, permissions)).rejects.toThrow(/권한이 바뀌지 않음/);
    }
  });

  it('다른 사용자(Secure Folder 150)의 상태를 읽지 않는다', () => {
    const { sh } = phone(['CAMERA'], { CAMERA: { granted: false, flags: [] } });
    return sh('dumpsys package x').then((r) => expect(parsePermissions(r.output).granted.get(`${P}CAMERA`)?.granted).toBe(false));
  });
});

describe('clearAndroidApp', () => {
  it('Success 만 성공으로 보고, Sinclair 헬퍼는 지우지 않는다', async () => {
    const sent: string[] = [];
    const sh = (output: string, exitCode: number) => async (c: string) => { sent.push(c); return { output, exitCode }; };
    await clearAndroidApp(sh('Success\n', 0), APP);
    expect(sent).toEqual([`pm clear --user 0 'com.shop'`]);
    await expect(clearAndroidApp(sh('Failed\n', 0), APP)).rejects.toThrow(/지우지 못함/);
    await expect(clearAndroidApp(sh('', 1), APP)).rejects.toThrow(/설치되지 않은/);
    sent.length = 0;
    await expect(clearAndroidApp(sh('Success\n', 0), 'io.sinclair.helper')).rejects.toMatchObject({ code: -32602 });
    expect(sent).toEqual([]);
  });
});
