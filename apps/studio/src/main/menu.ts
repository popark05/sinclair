// 앱 메뉴. Electron 기본 메뉴는 영어이고 '새로 고침'(⌘R)이 있어, 누르면 적어 둔 목표와 저장하지 않은 코드가 묻지 않고 사라졌다.
// 여기에는 창을 다시 읽는 항목이 없다. 실행·중지·저장·탭 이동은 렌더러가 보이는 탭에 맞게 처리한다.
import type { MenuItemConstructorOptions } from 'electron';
import { TAB_IDS, TAB_LABEL, type StudioCommand } from '../shared/commands.ts';

export function menuTemplate({ mac, dev, appName, send }: { mac: boolean; /** 개발 모드: 개발자 도구 */ dev: boolean; appName: string; send(c: StudioCommand): void }): MenuItemConstructorOptions[] {
  const item = (label: string, accelerator: string, c: StudioCommand): MenuItemConstructorOptions => ({ label, accelerator, click: () => send(c) });
  return [
    ...(mac ? [{ label: appName, submenu: [
      { role: 'about', label: `${appName}에 관하여` }, { type: 'separator' }, { role: 'services', label: '서비스' }, { type: 'separator' },
      { role: 'hide', label: `${appName} 가리기` }, { role: 'hideOthers', label: '다른 앱 가리기' }, { role: 'unhide', label: '모두 보기' }, { type: 'separator' }, { role: 'quit', label: `${appName} 끝내기` },
    ] } satisfies MenuItemConstructorOptions] : []),
    { label: '파일', submenu: [item('저장', 'CmdOrCtrl+S', 'save'), { type: 'separator' }, mac ? { role: 'close', label: '창 닫기' } : { role: 'quit', label: '끝내기' }] },
    { label: '편집', submenu: [
      { role: 'undo', label: '실행 취소' }, { role: 'redo', label: '다시 실행' }, { type: 'separator' },
      { role: 'cut', label: '오려두기' }, { role: 'copy', label: '복사' }, { role: 'paste', label: '붙여넣기' }, { role: 'selectAll', label: '모두 선택' },
    ] },
    { label: '실행', submenu: [item('실행', 'CmdOrCtrl+Return', 'run'), item('중지', 'CmdOrCtrl+.', 'stop'), { type: 'separator' }, item('기기로 Tab 키 보내기', 'Ctrl+Tab', 'device-tab')] },
    { label: '보기', submenu: [
      ...TAB_IDS.map((t, i) => item(TAB_LABEL[t], `CmdOrCtrl+${i + 1}`, `tab:${t}`)), { type: 'separator' },
      { role: 'resetZoom', label: '실제 크기' }, { role: 'zoomIn', label: '확대' }, { role: 'zoomOut', label: '축소' }, { type: 'separator' }, { role: 'togglefullscreen', label: '전체 화면' },
      ...(dev ? [{ type: 'separator' }, { role: 'toggleDevTools', label: '개발자 도구' }] satisfies MenuItemConstructorOptions[] : []),
    ] },
    { role: 'windowMenu', label: '윈도우', submenu: [{ role: 'minimize', label: '최소화' }, ...(mac ? [{ role: 'zoom', label: '확대/축소' }, { type: 'separator' }, { role: 'front', label: '모두 앞으로 가져오기' }] satisfies MenuItemConstructorOptions[] : [])] },
  ];
}
