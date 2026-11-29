// 테스트 탭(studio-2 03): 테스트 폴더의 *.sinclair.ts 목록 → 고르면 편집기에. 고치면 저장 안 됨 표시, ⌘S·저장 버튼, 새 파일·이름 바꾸기.
// 파일 접근은 메인 프로세스가 테스트 폴더 안으로만 한다(api.tests). 실행·멈춤은 04·05 에서 이 탭에 더한다.
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Text } from '@astryxdesign/core/Text';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import type { StudioApi } from '../../shared/studio-ipc.ts';
// Monaco 는 크다(TS 워커 12MB): 파일을 처음 열 때 불러온다
const CodeEditor = lazy(() => import('./CodeEditor.tsx').then((m) => ({ default: m.CodeEditor })));

/** 파일 목록 칸 폭(토큰으로) */
const styles = { fileColumn: { width: 'calc(var(--spacing-8) * 8)' } };
const SUFFIX = '.sinclair.ts';
export const NEW_TEST_TEMPLATE = `import { test } from '@sinclair/runner';

test('새 테스트', async ({ app, screen, expect, agent }) => {
  // await app.restart('앱 id');
});
`;
/** 사람이 친 이름 → 테스트 파일 경로(확장자 붙임, 앞뒤 공백·슬래시 정리) */
export const toTestPath = (name: string): string => { const n = name.trim().replace(/^\/+|\/+$/g, ''); return n.endsWith(SUFFIX) ? n : `${n}${SUFFIX}`; };
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function TestsPanel({ api, onOpen }: { api: StudioApi; /** 연 파일이 바뀔 때(04 의 실행이 쓴다) */ onOpen?: (file: string | undefined, content: string) => void }) {
  const tests = api.tests!;
  const [dir, setDir] = useState('');
  const [files, setFiles] = useState<string[]>([]);
  const [open, setOpen] = useState<{ file: string; saved: string; text: string } | undefined>();
  const [newName, setNewName] = useState('');
  const [renameTo, setRenameTo] = useState('');
  const [error, setError] = useState('');
  const dirty = open !== undefined && open.text !== open.saved;

  const refresh = useCallback(async () => { const r = await tests.list(); setDir(r.dir); setFiles(r.files); }, [tests]);
  useEffect(() => { void refresh().catch((e: unknown) => setError(message(e))); }, [refresh]);
  useEffect(() => { onOpen?.(open?.file, open?.text ?? ''); }, [open?.file, open?.text, onOpen]);

  const attempt = async (f: () => Promise<void>): Promise<void> => { setError(''); try { await f(); } catch (e) { setError(message(e)); } };
  const openFile = (file: string): Promise<void> => attempt(async () => {
    if (dirty && open!.file !== file && !window.confirm(`${open!.file} 을 저장하지 않았습니다. 버리고 열까요?`)) return;
    const text = await tests.read(file);
    setOpen({ file, saved: text, text });
    setRenameTo(file.slice(0, -SUFFIX.length));
  });
  const save = (): Promise<void> => attempt(async () => { if (!open) return; const text = open.text; await tests.write(open.file, text); setOpen((o) => (o ? { ...o, saved: text } : o)); });
  const create = (): Promise<void> => attempt(async () => { const file = toTestPath(newName); await tests.create(file, NEW_TEST_TEMPLATE); setNewName(''); await refresh(); await openFile(file); });
  const rename = (): Promise<void> => attempt(async () => {
    if (!open) return;
    const to = toTestPath(renameTo);
    if (to === open.file) return;
    await tests.rename(open.file, to);
    setOpen({ ...open, file: to });
    await refresh();
  });

  return (
    <Stack direction="horizontal" gap={0} height="100%">
      <StackItem size="static" style={styles.fileColumn} isScrollable>
        <Stack direction="vertical" gap={2} padding={2}>
          <Text type="supporting" color="secondary" maxLines={2}>{dir}</Text>
          <TextInput label="새 파일 이름" isLabelHidden size="sm" placeholder="새 파일 이름(예: shop/cart)" value={newName} onChange={setNewName} />
          <Button label="새 파일" size="sm" variant="secondary" isDisabled={!newName.trim()} onClick={() => void create()} />
          {files.length ? (
            <List>{files.map((f) => <ListItem key={f} label={f} isSelected={open?.file === f} onClick={() => void openFile(f)} />)}</List>
          ) : <Text type="supporting" color="secondary">테스트 파일이 없음</Text>}
        </Stack>
      </StackItem>
      <StackItem size="fill">
        {open ? (
          <Stack direction="vertical" gap={1} height="100%">
            <Stack direction="horizontal" gap={2} padding={1}>
              <StackItem size="fill"><Text type="supporting" maxLines={1}>{open.file}{dirty ? ' ● 저장 안 됨' : ''}</Text></StackItem>
              <Button label="저장" size="sm" variant="secondary" isDisabled={!dirty} onClick={() => void save()} />
            </Stack>
            <Stack direction="horizontal" gap={1} padding={1}>
              <StackItem size="fill"><TextInput label="새 이름" isLabelHidden size="sm" placeholder="새 이름" value={renameTo} onChange={setRenameTo} /></StackItem>
              <Button label="이름 바꾸기" size="sm" variant="secondary" onClick={() => void rename()} />
            </Stack>
            <StackItem size="fill">
              <Suspense fallback={<Text type="supporting" color="secondary">편집기 불러오는 중…</Text>}>
                <CodeEditor path={open.file} value={open.text} onChange={(text) => setOpen((o) => (o ? { ...o, text } : o))} onSave={() => void save()} />
              </Suspense>
            </StackItem>
          </Stack>
        ) : <EmptyState title="테스트 파일을 고르세요" description="왼쪽 목록에서 파일을 고르거나 새 파일을 만드세요" />}
        {error ? <Text role="alert">오류: {error}</Text> : null}
      </StackItem>
    </Stack>
  );
}
