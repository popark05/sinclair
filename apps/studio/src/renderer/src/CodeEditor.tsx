// 테스트 편집기(studio-2 03): Monaco TypeScript. path 가 모델 이름이라 파일마다 따로 되돌리기·커서를 가진다. ⌘S/Ctrl+S 는 onSave, ⌘Enter/Ctrl+Enter 는 onRun.
// marks: 실패한 줄을 붉게 칠하고 그 줄 아래에 까닭을 적는다. reveal: 고른 테스트의 줄로 옮긴다.
import { useEffect, useRef, useState } from 'react';
import { Editor, type OnMount } from '@monaco-editor/react';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import './monaco-setup.ts';
import './code-editor.css';

type Monaco = Parameters<OnMount>[0];
export interface LineMark { line: number; text: string; tone: 'error' | 'warning' }

export function CodeEditor({ path, value, onChange, onSave, onRun, marks, reveal }: { path: string; value: string; onChange(v: string): void; onSave(): void; onRun?: () => void; marks?: LineMark[]; /** nonce 가 바뀔 때마다 그 줄로 */ reveal?: { line: number; nonce: number } | undefined }) {
  // 단축키는 마운트 때 한 번 등록된다 — 그때의 onSave(옛 내용을 쥔 함수)를 부르지 않게 늘 최신을 ref 로(실기 스모크에서 ⌘S 가 옛 내용을 저장했다)
  const isDark = useMediaQuery('(prefers-color-scheme: dark)'); // 앱이 어두울 때 편집기만 하얗게 남지 않게
  const now = useRef({ onSave, onRun });
  now.current = { onSave, onRun };
  const [editor, setEditor] = useState<Monaco>();
  const key = JSON.stringify(marks ?? []);
  useEffect(() => {
    const model = editor?.getModel();
    if (!editor || !model) return;
    const shown = (JSON.parse(key) as LineMark[]).filter((m) => m.line <= model.getLineCount());
    if (!shown.length) return;
    const drawn = editor.createDecorationsCollection(shown.map((m) => ({
      range: { startLineNumber: m.line, startColumn: 1, endLineNumber: m.line, endColumn: model.getLineMaxColumn(m.line) },
      options: { isWholeLine: true, className: `studio-line-${m.tone}`, linesDecorationsClassName: `studio-gutter-${m.tone}`, hoverMessage: { value: m.text } },
    })));
    // 까닭은 줄 끝이 아니라 줄 아래에: 편집기가 좁으면 줄 끝은 화면 밖이다
    const zones: string[] = [];
    const notes: HTMLElement[] = [];
    const fit = (): void => { for (const n of notes) n.style.maxWidth = `${editor.getLayoutInfo().contentWidth}px`; }; // 줄이 길어 옆으로 넘쳐도 까닭은 보이는 폭 안에서 줄을 바꾼다
    editor.changeViewZones((z) => {
      for (const m of shown) {
        const note = document.createElement('p');
        note.className = `studio-note studio-note-${m.tone}`;
        note.textContent = m.text;
        notes.push(note);
        zones.push(z.addZone({ afterLineNumber: m.line, heightInLines: 2, domNode: note }));
      }
    });
    fit();
    const resized = editor.onDidLayoutChange(fit);
    editor.revealLineInCenterIfOutsideViewport(shown[0]!.line);
    return () => { drawn.clear(); resized.dispose(); editor.changeViewZones((z) => { for (const id of zones) z.removeZone(id); }); };
  }, [editor, path, key]);
  useEffect(() => { if (editor && reveal) editor.revealLineInCenter(reveal.line); }, [editor, reveal?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Editor theme={isDark ? 'vs-dark' : 'light'}
      path={`file:///tests/${path}`}
      language="typescript"
      value={value}
      onChange={(v) => onChange(v ?? '')}
      onMount={(e, m) => {
        e.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => now.current.onSave());
        e.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => now.current.onRun?.());
        setEditor(e);
      }}
      options={{ minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, automaticLayout: true, tabSize: 2 }}
    />
  );
}
