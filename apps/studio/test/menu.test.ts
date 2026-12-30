// @vitest-environment node
// 앱 메뉴: 창을 다시 읽는 항목이 없다(⌘R 로 적어 둔 목표와 저장하지 않은 코드가 사라졌다). 실행·중지·저장·탭 이동은 명령으로 렌더러에.
import { describe, expect, it } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { menuTemplate } from '../src/main/menu.ts';

const flat = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] => items.flatMap((i) => [i, ...flat((i.submenu as MenuItemConstructorOptions[] | undefined) ?? [])]);

describe('menuTemplate', () => {
  it.each([[true, true], [false, true], [false, false]])('다시 읽기 없음, 보이는 이름은 한국어(mac %s, dev %s)', (mac, dev) => {
    const items = flat(menuTemplate({ mac, dev, appName: 'Sinclair Studio', send: () => {} }));
    expect(items.some((i) => /reload/i.test(i.role ?? '') || i.accelerator === 'CmdOrCtrl+R')).toBe(false);
    for (const i of items) if (i.type !== 'separator') expect(i.label, i.role).toMatch(/[가-힣]|Sinclair/);
    const keys = items.flatMap((i) => (i.accelerator ? [i.accelerator] : []));
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('누르면 명령을 보낸다', () => {
    const sent: string[] = [];
    for (const i of flat(menuTemplate({ mac: true, dev: false, appName: 'S', send: (c) => sent.push(c) }))) (i.click as (() => void) | undefined)?.();
    expect(sent).toEqual(['save', 'run', 'stop', 'device-tab', 'tab:session', 'tab:tests', 'tab:trace', 'tab:recordings', 'tab:explore', 'tab:graph']);
  });
});
