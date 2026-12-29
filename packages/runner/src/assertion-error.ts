/** 판정 실패. 기대/실제와 마지막 관찰 요약을 담는다. 엔진 문제(ambiguous, secure-read 등)는 EngineError 그대로 */
export class AssertionError extends Error {
  constructor(readonly matcher: string, readonly expected: unknown, readonly actual: unknown, message: string) {
    super(message);
    this.name = 'AssertionError';
  }
}
