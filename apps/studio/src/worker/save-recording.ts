// 녹화 캐시 저장(studio 06): 세션 녹화를 러너와 같은 키(cacheKey: 테스트 이름·엔진(mobile|web)·시작 앱·목표·반복 0)로 control-plane /cache 에 쓴다.
// 그러면 내보낸 자연어 테스트(`agent.act(목표)`)가 첫 실행부터 모델 없이 재생된다.
import { CACHE_SCHEMA, parseCacheEntry, type CacheEntry } from '@sinclair/protocol';
import { cacheableRecording, webOriginOf, type ActRecording } from '@sinclair/agent';
import { cacheKey } from '@sinclair/runner';

export interface SaveRecordingInput { controlPlane: string; testId: string; goal: string; app: string; recording: ActRecording }

export async function saveRecording(input: SaveRecordingInput, doFetch: typeof fetch = fetch): Promise<{ key: string }> {
  let base: URL;
  try { base = new URL(input.controlPlane); } catch { throw new Error(`control-plane 주소가 아님: ${input.controlPlane}`); }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') throw new Error(`control-plane 주소는 http(s) 여야 함: ${input.controlPlane}`);
  // 이번 실행의 값(화면에서 읽은 코드·날짜)을 입력한 세션은 그 앞까지만 저장한다 — 옛 값이 재생되지 않게(러너와 같은 규칙, recording-cache 08)
  const rec = cacheableRecording(input.recording);
  if (!rec) throw new Error('녹화 캐시에 저장할 앞부분이 없음: 첫 입력부터 이번 실행의 값(화면에서 읽은 값·날짜)이라 재생할 액션이 없다');
  // 키를 만든 값(엔진 이름은 내보낸 테스트를 도는 runner-agent 의 엔진과 같아야 키가 맞는다: 앱이 웹 origin(세션 startApp — studio-web)이면 web, 아니면 mobile)
  const web = webOriginOf(input.app);
  const about = { testId: input.testId, engine: web ? 'web' : 'mobile', app: web ?? input.app, instruction: input.goal, callIndex: 0 };
  const entry: CacheEntry = { schema: CACHE_SCHEMA, createdAt: new Date().toISOString(), recordedBy: { agentId: 'studio' }, start: input.app ? { app: input.app } : {}, actions: rec.actions, end: rec.end, ...(rec.gap ? { gap: rec.gap } : {}), about };
  const parsed = parseCacheEntry(entry);
  if (!parsed.ok) throw new Error(`녹화가 계약을 통과하지 못함: ${parsed.errors.join('; ')}`);
  const key = cacheKey(about);
  let res: Response;
  try {
    res = await doFetch(`${input.controlPlane.replace(/\/+$/, '')}/cache/${key}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(entry) });
  } catch (err) { throw new Error(`control-plane 에 닿지 않음(${input.controlPlane}): ${err instanceof Error ? err.message : String(err)}`); }
  if (!res.ok) throw new Error(`control-plane 이 녹화를 받지 않음: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return { key };
}
