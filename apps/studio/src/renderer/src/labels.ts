// 렌더러 공용 문구: 시도 결과 이름, IPC 오류 문구 정리(실행 패널·트레이스·테스트 탭이 같이 쓴다).
export const RESULT_LABEL: Record<string, string> = { passed: '통과', failed: '실패', blocked: '막힘', skipped: '건너뜀' };
/** ipcRenderer.invoke 가 붙이는 "Error invoking remote method '…': Error: " 머리를 떼고 사람이 읽을 사유만 */
export const ipcErrorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
