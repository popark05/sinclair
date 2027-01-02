// 렌더러 공용 문구: 시도 결과 이름, IPC 오류 문구 정리(실행 패널·트레이스·테스트 탭이 같이 쓴다).
export const RESULT_LABEL: Record<string, string> = { passed: '통과', failed: '실패', blocked: '막힘', skipped: '건너뜀' };
/** 러너의 오류 코드 → 사람 말. 모르는 코드는 그대로 */
const ERROR_CODE: Record<string, string> = { assertion: '기대한 화면과 달라요', agent: 'AI가 목표를 이루지 못했어요', 'device-unavailable': '기기를 쓸 수 없어요', 'agent-config': 'AI가 연결되지 않았어요', 'agent-blocked': 'AI가 더 나아가지 못했어요', 'secret-missing': '비밀값이 없어요', 'load-error': '파일을 읽지 못했어요', 'test-timeout': '제한 시간을 넘겼어요', stopped: '중지했어요', cancelled: '시작하기 전에 중지했어요', 'cache-miss': '녹화가 없어요', 'cache-stale': '화면이 녹화와 달라졌어요', error: '테스트 코드에 오류가 있어요' };
/** 언제(12. 30. 14:20) */
export const whenText = (iso: string): string => new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
export const errorCodeText = (code: string): string => ERROR_CODE[code] ?? code;
/** ipcRenderer.invoke 가 붙이는 "Error invoking remote method '…': Error: " 머리를 떼고 사람이 읽을 사유만 */
export const ipcErrorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
