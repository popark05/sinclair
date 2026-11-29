// Monaco 설정(studio-2 03): 데스크탑이라 CDN 로더 대신 번들한 monaco·워커를 쓴다(@monaco-editor/react 는 기본이 CDN — 오프라인이면 "Loading" 에 멈춘다).
// 기본 워커는 ESM 번들에서 $loadForeignModule 이 실패해 언어별 전용 워커를 쓴다(EverMock 에서 겪은 것). 이 모듈을 import 하는 순간 한 번 설정한다(편집기 마운트 전).
import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
import { RUNNER_DTS } from '../../shared/runner-dts.ts';

(self as unknown as { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = {
  getWorker(_id, label) { return label === 'typescript' || label === 'javascript' ? new tsWorker() : new editorWorker(); },
};
const ts = monaco.languages.typescript.typescriptDefaults;
ts.setCompilerOptions({ target: monaco.languages.typescript.ScriptTarget.ES2020, module: monaco.languages.typescript.ModuleKind.ESNext, moduleResolution: monaco.languages.typescript.ModuleResolutionKind.NodeJs, strict: true, allowNonTsExtensions: true });
// 테스트 파일이 import 하는 @sinclair/runner 의 공개 표면(자동 완성·오류 표시)
ts.addExtraLib(RUNNER_DTS, 'file:///node_modules/@sinclair/runner/index.d.ts');
loader.config({ monaco });
