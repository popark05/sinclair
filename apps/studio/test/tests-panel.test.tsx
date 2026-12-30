// @vitest-environment jsdom
// 테스트 탭(studio-2 03): 테스트 폴더의 *.sinclair.ts 트리 → 고르면 편집기에 열고, 고치면 저장 안 됨 표시, 저장(⌘S·버튼)하면 사라진다.
// 새 파일(이름 → 템플릿), 이름 바꾸기. Monaco 는 jsdom 에서 돌지 않아 편집기 자리를 텍스트 칸으로 바꿔 시험한다.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import type { StudioApi } from '../src/shared/studio-ipc.ts';

vi.mock('../src/renderer/src/CodeEditor.tsx', () => ({
  CodeEditor: ({ value, onChange, onSave, path }: { value: string; onChange(v: string): void; onSave(): void; path: string }) => (
    <textarea aria-label={`편집기 ${path}`} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 's' && e.metaKey) onSave(); }} />
  ),
}));
const { TestsPanel } = await import('../src/renderer/src/TestsPanel.tsx');

afterEach(cleanup);
vi.setConfig({ testTimeout: 20_000 });

function setup(initial: Record<string, string> = { 'login.sinclair.ts': '// login', 'shop/cart.sinclair.ts': '// cart' }, active?: boolean) {
  const files = { ...initial };
  const calls: unknown[] = [];
  const tests = {
    list: async () => ({ dir: '/home/qa/Sinclair/tests', files: Object.keys(files).sort() }),
    read: async (f: string) => files[f]!,
    write: async (f: string, c: string) => { calls.push(['write', f, c]); files[f] = c; },
    create: async (f: string, c: string) => { calls.push(['create', f]); if (files[f]) throw new Error(`이미 있음: ${f}`); files[f] = c; },
    rename: async (a: string, b: string) => { calls.push(['rename', a, b]); files[b] = files[a]!; delete files[a]; },
  };
  const view = render(<TestsPanel api={{ tests } as unknown as StudioApi} {...(active !== undefined ? { active } : {})} />);
  return { files, calls, rerender: (a: boolean) => view.rerender(<TestsPanel api={{ tests } as unknown as StudioApi} active={a} />) };
}

const openRename = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: '실행 옵션' })); }); await act(async () => { fireEvent.click(await screen.findByRole('menuitem', { name: '이름 바꾸기' })); }); };

describe('TestsPanel', () => {
  it('폴더와 파일 목록, 고르면 편집기에 연다', async () => {
    setup();
    expect(await screen.findAllByText('/home/qa/Sinclair/tests')).toHaveLength(2) /* 줄과, 다 보이는 풍선 도움말 */;
    fireEvent.click(await screen.findByRole('button', { name: 'shop/cart.sinclair.ts' }));
    expect(((await screen.findByLabelText('편집기 shop/cart.sinclair.ts')) as HTMLTextAreaElement).value).toBe('// cart');
  });

  it('고치면 저장 안 됨 표시, ⌘S 로 저장하면 사라진다; 버튼으로도 저장', async () => {
    const { calls } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'login.sinclair.ts' }));
    const ed = await screen.findByLabelText('편집기 login.sinclair.ts');
    fireEvent.change(ed, { target: { value: '// 고침' } });
    expect(screen.getByText(/저장 안 됨/)).toBeTruthy();
    await act(async () => { fireEvent.keyDown(ed, { key: 's', metaKey: true }); });
    await waitFor(() => expect(screen.queryByText(/저장 안 됨/)).toBeNull());
    expect(calls).toContainEqual(['write', 'login.sinclair.ts', '// 고침']);
    fireEvent.change(ed, { target: { value: '// 또 고침' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '저장' })); });
    expect(calls).toContainEqual(['write', 'login.sinclair.ts', '// 또 고침']);
  });

  it('저장 안 된 파일에서 다른 파일로 가려 하면 묻고, 취소하면 그대로', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'login.sinclair.ts' }));
    fireEvent.change(await screen.findByLabelText('편집기 login.sinclair.ts'), { target: { value: '// 고침' } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'shop/cart.sinclair.ts' }));
    expect(confirm).toHaveBeenCalled();
    expect(screen.getByLabelText('편집기 login.sinclair.ts')).toBeTruthy();
    confirm.mockRestore();
  });

  it('새 파일: 이름(확장자 자동)으로 만들고 연다; 이름 바꾸기', async () => {
    const { calls } = setup();
    await screen.findByRole('button', { name: 'login.sinclair.ts' });
    fireEvent.click(screen.getByRole('button', { name: '새 파일' }));
    fireEvent.change(await screen.findByLabelText('새 파일 이름'), { target: { value: 'search' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '만들기' })); });
    expect(calls).toContainEqual(['create', 'search.sinclair.ts']);
    expect(await screen.findByLabelText('편집기 search.sinclair.ts')).toBeTruthy();
    await openRename();
    fireEvent.change(screen.getByLabelText('새 이름'), { target: { value: 'find/search' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '이름 바꾸기' })); });
    expect(calls).toContainEqual(['rename', 'search.sinclair.ts', 'find/search.sinclair.ts']);
    expect(await screen.findByLabelText('편집기 find/search.sinclair.ts')).toBeTruthy();
  });

  it('오류(이미 있음 등)는 사유를 보인다', async () => {
    setup();
    await screen.findByRole('button', { name: 'login.sinclair.ts' });
    fireEvent.click(screen.getByRole('button', { name: '새 파일' }));
    fireEvent.change(await screen.findByLabelText('새 파일 이름'), { target: { value: 'login' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '만들기' })); });
    expect((await screen.findAllByRole('alert')).some((a) => /파일을 만들지 못했어요.*이미 있/.test(a.textContent ?? ''))).toBe(true);
  });

  // verify-studio 에서 드러남: 목록을 앱 시작 때 한 번만 읽어 그 뒤 생긴 파일('Cycle 로 실행'·'테스트 폴더에 저장'·밖에서 만든 파일)이 안 보였다
  it('탭이 다시 보일 때(active) 목록을 다시 읽는다', async () => {
    const { files, rerender } = setup(undefined, true);
    await screen.findByRole('button', { name: 'login.sinclair.ts' });
    rerender(false);
    files['new.sinclair.ts'] = '// 새';
    rerender(true);
    expect(await screen.findByRole('button', { name: 'new.sinclair.ts' })).toBeTruthy();
  });

  // 코드 리뷰 c5: 이름을 바꾸는 동안 친 글자가 옛 상태로 덮여 사라졌다
  it('이름 바꾸기를 기다리는 동안 고친 내용은 남는다', async () => {
    let release!: () => void;
    const files: Record<string, string> = { 'a.sinclair.ts': '// a' };
    const tests = {
      list: async () => ({ dir: '/t', files: Object.keys(files) }), read: async (f: string) => files[f]!, write: async () => {}, create: async () => {},
      rename: async (a: string, b: string) => { await new Promise<void>((r) => { release = r; }); files[b] = files[a]!; delete files[a]; },
    };
    render(<TestsPanel api={{ tests } as unknown as StudioApi} />);
    fireEvent.click(await screen.findByRole('button', { name: 'a.sinclair.ts' }));
    await screen.findByLabelText('편집기 a.sinclair.ts');
    await openRename();
    fireEvent.change(screen.getByLabelText('새 이름'), { target: { value: 'b' } });
    fireEvent.click(screen.getByRole('button', { name: '이름 바꾸기' }));
    fireEvent.change(screen.getByLabelText('편집기 a.sinclair.ts'), { target: { value: '// 바꾸는 동안 고침' } });
    await act(async () => { release(); });
    expect(((await screen.findByLabelText('편집기 b.sinclair.ts')) as HTMLTextAreaElement).value).toBe('// 바꾸는 동안 고침');
  });
});

