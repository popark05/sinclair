// 테스트 편집기(studio-2 03): Monaco TypeScript. path 가 모델 이름이라 파일마다 따로 되돌리기·커서를 가진다. ⌘S/Ctrl+S 는 onSave.
import { useRef } from 'react';
import { Editor } from '@monaco-editor/react';
import './monaco-setup.ts';

export function CodeEditor({ path, value, onChange, onSave }: { path: string; value: string; onChange(v: string): void; onSave(): void }) {
  // 단축키는 마운트 때 한 번 등록된다 — 그때의 onSave(옛 내용을 쥔 함수)를 부르지 않게 늘 최신을 ref 로(실기 스모크에서 ⌘S 가 옛 내용을 저장했다)
  const save = useRef(onSave);
  save.current = onSave;
  return (
    <Editor
      path={`file:///tests/${path}`}
      language="typescript"
      value={value}
      onChange={(v) => onChange(v ?? '')}
      onMount={(editor, m) => { editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => save.current()); }}
      options={{ minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, automaticLayout: true, tabSize: 2 }}
    />
  );
}
