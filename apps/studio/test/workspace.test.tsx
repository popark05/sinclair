// @vitest-environment jsdom
// 렌더러(studio 01): astryx ide 틀 위의 4영역(기기·세션 탭·Inspector·로그 드로어)과 작업 프로세스 상태.
import './jsdom-polyfills.ts';
import { describe, it, expect, afterEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { Workspace } from '../src/renderer/src/Workspace.tsx';
import type { StudioApi, StudioSnapshot, TraceLoad, WorkerStatus } from '../src/shared/studio-ipc.ts';

afterEach(cleanup);
const api = (status: WorkerStatus): StudioApi => ({ getWorkerStatus: async () => status, onWorkerStatus: () => () => {}, ping: async () => ({ roundTripMs: 3, node: 'v24.13.0' }),
  connection: async () => ({ mode: 'own', detail: '직접' }), listDevices: async () => [], foregroundApp: async () => null, agentStatus: async () => ({ ready: false, reason: '키 없음' }), onEvent: () => () => {} }) as unknown as StudioApi;

describe('Workspace', () => {
  it('기기·세션·로그 영역', async () => {
    render(<Workspace api={api({ state: 'ready', node: 'v24.13.0', pid: 1 })} />);
    for (const name of ['기기', '세션', '로그']) expect(await screen.findByRole('region', { name })).toBeTruthy();
  });

  it('로그 드로어에 작업 프로세스 상태(Node 버전)', async () => {
    render(<Workspace api={api({ state: 'ready', node: 'v24.13.0', pid: 1 })} />);
    expect((await screen.findByRole('region', { name: '로그' })).textContent).toMatch(/작업 프로세스.*준비됨.*v24\.13\.0/);
  });

  it('작업 프로세스가 죽었으면 그 사유', async () => {
    render(<Workspace api={api({ state: 'exited', error: 'spawn node ENOENT' })} />);
    expect((await screen.findByRole('region', { name: '로그' })).textContent).toMatch(/종료됨.*ENOENT/);
  });
});

describe('Inspector 가 보이는 탭', () => {
  const live: StudioSnapshot = { png: '', capturedAt: 'x', root: { ref: '@r', role: 'root', rect: { x: 0, y: 0, width: 1080, height: 2400 }, children: [{ ref: '@pay', role: 'button', name: '결제하기', rect: { x: 0, y: 0, width: 100, height: 100 } }] } };
  const trace: TraceLoad = { handle: 'h', problems: [], attempts: [{ attemptId: 'a', trace: { schema: 1, runId: 'r', attemptId: 'a', testId: '결제', attemptNo: 1, startedAt: '2026-12-30T00:00:00.000Z', result: 'failed', steps: [
    { index: 0, kind: 'locator', instruction: '트리 있음', durationMs: 1, modelCalls: 0, tree: '000.tree.json' },
  ] } }] };
  const full = (): StudioApi => ({
    ...api({ state: 'ready' }),
    listDevices: async () => [{ id: 'DEVICE0001', platform: 'android', model: '예시폰', osVersion: '16', state: 'device' }], snapshot: async () => live,
    tests: { list: async () => ({ dir: '/tests', files: [] }) },
    trace: { load: async () => trace, openDir: async () => trace, file: async () => ({ kind: 'tree', root: { ref: '@t', role: 'root', children: [{ ref: '@old', role: 'button', name: '그때의 버튼' }] } }) },
    recordings: { list: async () => [] },
    graphs: { list: async () => [] },
  }) as unknown as StudioApi;
  const inspector = () => screen.queryByRole('region', { name: 'Inspector' });
  const tab = (name: string) => act(async () => { fireEvent.click(screen.getAllByText(name)[0]!); });

  it('테스트 탭에서만 보이고 세션·녹화·탐색·그래프 탭에서는 없다', async () => {
    render(<Workspace api={full()} />);
    await screen.findByRole('region', { name: '세션' });
    for (const name of ['세션', '녹화', '탐색', '그래프', '트레이스']) { await tab(name); expect(inspector(), name).toBeNull(); }
    await tab('테스트');
    expect(await within(inspector()!).findByText('button "결제하기"')).toBeTruthy();
  });

  it('테스트 탭의 트리에서 고른 노드는 세션 탭의 요소 판정 대상으로 남는다', async () => {
    render(<Workspace api={full()} />);
    await screen.findByText(/테스트 탭의 화면 트리에서 노드를 고르면 요소 판정/);
    await tab('테스트');
    fireEvent.click(await within(inspector()!).findByText('button "결제하기"'));
    await tab('세션');
    expect(inspector()).toBeNull();
    expect((await screen.findByRole('region', { name: '요소 판정' })).textContent).toMatch(/getByRole\('button', \{ name: '결제하기'/);
  });

  it('트레이스 탭은 트리가 남은 스텝을 골랐을 때 그 트리를 보인다(지금 기기의 트리가 아니라)', async () => {
    render(<Workspace api={full()} />);
    await tab('트레이스');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '트레이스 폴더 열기' })); });
    expect(inspector()).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /트리 있음/ })); });
    await waitFor(() => expect(inspector()).toBeTruthy());
    expect(within(inspector()!).getByText('button "그때의 버튼"')).toBeTruthy();
    expect(within(inspector()!).queryByText('button "결제하기"')).toBeNull();
    await tab('녹화');
    expect(inspector()).toBeNull();
  });
});

describe('기기 패널 접기', () => {
  it('경계선을 더블클릭해 접으면 다시 여는 버튼이 남고, 누르면 패널이 돌아온다', async () => {
    render(<Workspace api={api({ state: 'ready' })} />);
    await screen.findByRole('region', { name: '기기' });
    expect(screen.queryByRole('button', { name: '기기 패널 열기' })).toBeNull();
    await act(async () => { fireEvent.doubleClick(screen.getByRole('separator', { name: '기기 패널 크기 조절' })); });
    expect(screen.queryByRole('region', { name: '기기' })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '기기 패널 열기' })); });
    expect(screen.getByRole('region', { name: '기기' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '기기 패널 열기' })).toBeNull();
  });
});
