// @vitest-environment node
// 녹화 캐시 저장(studio 06): 세션의 녹화를 러너와 같은 키(cacheKey: 테스트 이름·mobile·시작 앱·목표·0)로 control-plane /cache 에 — 내보낸 자연어 테스트가 첫 실행부터 재생된다.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { startControlPlane, type RunningControlPlane } from '@sinclair/control-plane';
import { cacheKey } from '@sinclair/runner';
import { saveRecording } from '../src/worker/save-recording.ts';

let cp: RunningControlPlane;
let url: string;
beforeEach(async () => { cp = await startControlPlane({ host: '127.0.0.1', port: 0, store: 'memory', db: 'unused' }); url = `http://127.0.0.1:${cp.server.port}`; });
afterEach(async () => { await cp.close(); });

const recording = { actions: [{ tool: 'tap' as const, target: { role: 'button', label: '검색' }, summary: 'tap button "검색"' }], end: { anchors: [{ role: 'text', label: '검색 결과' }] } };

describe('saveRecording', () => {
  it('러너 키로 PUT, GET 하면 같은 녹화(시작 앱 전제 포함)', async () => {
    const r = await saveRecording({ controlPlane: url, testId: 'YouTube 검색', goal: 'YouTube 에서 검색', app: 'com.google.android.youtube', recording });
    const key = cacheKey({ testId: 'YouTube 검색', engine: 'mobile', app: 'com.google.android.youtube', instruction: 'YouTube 에서 검색', callIndex: 0 });
    expect(r).toEqual({ key });
    const got = await (await fetch(`${url}/cache/${key}`)).json() as { start: { app: string }; actions: unknown[]; recordedBy: { agentId: string } };
    expect(got).toMatchObject({ start: { app: 'com.google.android.youtube' }, actions: recording.actions, recordedBy: { agentId: 'studio' } });
    expect(got).toMatchObject({ about: { testId: 'YouTube 검색', engine: 'mobile', app: 'com.google.android.youtube', instruction: 'YouTube 에서 검색', callIndex: 0 } }); // 찾기 정보(recording-edit 01)
  });

  it('웹(studio-web 03): 앱이 웹 origin 이면 엔진 web 키 — 러너가 웹 엔진으로 같은 테스트를 돌릴 때의 키', async () => {
    const r = await saveRecording({ controlPlane: url, testId: '장바구니', goal: '사과를 담는다', app: 'https://shop.example.com', recording });
    expect(r.key).toBe(cacheKey({ testId: '장바구니', engine: 'web', app: 'https://shop.example.com', instruction: '사과를 담는다', callIndex: 0 }));
    expect(await (await fetch(`${url}/cache/${r.key}`)).json()).toMatchObject({ start: { app: 'https://shop.example.com' } });
  });

  it('이번 실행의 값(gap)을 입력한 세션은 그 앞 액션만 gap 항목으로 저장한다 — 내보낸 테스트가 옛 코드를 다시 치지 않는다(recording-cache 08)', async () => {
    const withGap = { actions: [...recording.actions, { tool: 'type' as const, target: { role: 'textbox', placeholder: '코드' }, text: '482913', summary: 'type textbox [코드]' }, { tool: 'tap' as const, target: { role: 'button', label: '확인' }, summary: 'tap button "확인"' }], end: { anchors: [{ role: 'text', label: '인증되었습니다' }] }, gap: { at: 1, reason: 'minted-token' as const } };
    const { key } = await saveRecording({ controlPlane: url, testId: '인증', goal: '코드를 입력', app: 'com.app', recording: withGap });
    const got = await (await fetch(`${url}/cache/${key}`)).json() as { actions: unknown[]; end: { anchors: unknown[] }; gap: unknown };
    expect(got).toMatchObject({ actions: recording.actions, end: { anchors: [] }, gap: { reason: 'minted-token' } });
    expect(JSON.stringify(got)).not.toContain('482913');
  });

  it('첫 입력부터 이번 실행의 값이면 재생할 앞부분이 없어 저장하지 않고 사유로 던진다', async () => {
    const first = { actions: [{ tool: 'type' as const, target: { role: 'textbox', placeholder: '코드' }, text: '482913', summary: 'type textbox [코드]' }], end: { anchors: [] }, gap: { at: 0, reason: 'minted-token' as const } };
    await expect(saveRecording({ controlPlane: url, testId: '인증', goal: '코드를 입력', app: 'com.app', recording: first })).rejects.toThrow(/앞부분/);
  });

  it('control-plane 이 없거나 거부하면 사유로 던진다', async () => {
    await expect(saveRecording({ controlPlane: 'http://127.0.0.1:1', testId: 't', goal: 'g', app: '', recording })).rejects.toThrow(/control-plane/);
    await expect(saveRecording({ controlPlane: 'ftp://x', testId: 't', goal: 'g', app: '', recording })).rejects.toThrow(/http/);
  });
});
