// 앱 메뉴·단축키의 명령(실행·중지·저장)을 보이는 탭이 받는다. 감춘 탭은 받지 않는다(세션 탭에서 ⌘S 가 테스트 파일을 저장하지 않게).
import { useEffect, useRef } from 'react';
import type { StudioCommand } from '../../shared/commands.ts';
import type { StudioApi } from '../../shared/studio-ipc.ts';

export function useCommands(api: StudioApi, active: boolean, handlers: Partial<Record<StudioCommand, () => void>>): void {
  const now = useRef({ active, handlers });
  now.current = { active, handlers };
  useEffect(() => api.onCommand?.((c) => { if (now.current.active) now.current.handlers[c]?.(); }), [api]);
}
