// 실패한 시도의 앱 로그·크래시(mobai-adoption 04): 화면에는 "노드가 없음" 으로만 보이는 실패가 앱이 죽은 것인지 가린다.
import type { DeviceLogsResult, Engine } from '@sinclair/protocol';

/** 기기가 답하지 않아도 정리(restart)와 다음 테스트를 오래 붙잡지 않는다. iOS 는 크래시 기록이 생기기를 몇 초 기다린다 */
const LOG_TIMEOUT_MS = 20_000;

export async function readDeviceLog(engine: Engine, sinceMs: number, timeoutMs = LOG_TIMEOUT_MS): Promise<DeviceLogsResult | undefined> {
  if (!engine.diagnostics) return undefined;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${timeoutMs}ms 안에 읽지 못함`)), timeoutMs); });
  try { return await Promise.race([engine.diagnostics({ sinceMs }), late]); } finally { clearTimeout(timer); }
}

/** 가장 최근 크래시의 한 줄 사유 */
export function crashLine(log: DeviceLogsResult): string | undefined {
  const last = log.crashes.at(-1);
  return last && `${last.kind === 'anr' ? '앱이 응답 없음' : '앱이 죽음'}(${log.appId}): ${last.summary}`;
}

/** 아티팩트 파일 글. 남길 것이 없으면 undefined */
export function formatDeviceLog(log: DeviceLogsResult): string | undefined {
  if (!log.crashes.length && !log.text) return undefined;
  return [
    `앱: ${log.appId}`, ...(log.detail ? [`참고: ${log.detail}`] : []),
    ...log.crashes.flatMap((c, i) => ['', `===== ${c.kind === 'anr' ? '응답 없음' : '크래시'} ${i + 1}/${log.crashes.length}${c.at ? ` (${c.at})` : ''} =====`, c.summary, '', c.detail]),
    ...(log.text ? ['', `===== 앱 로그${log.truncated ? '(앞부분은 상한을 넘어 버림)' : ''} =====`, log.text] : []), '',
  ].join('\n');
}
