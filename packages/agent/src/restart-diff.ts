// 앱을 다시 띄운 앞뒤로 같은 글의 숫자가 달라진 것(버그 배시 후속 13). 탐색기가 재시작 뒤 "장바구니 (0)" 을 보고도 자기가 버튼을 잘못 눌렀다고 여겨 상태 유실을 놓쳤다.
import type { SemanticNode } from '@sinclair/protocol';

/** 재시작과 상관없이 바뀌는 숫자: 시각·상대 시간·비율·온도 */
const DRIFTS = /\d\s*[:%°]|\d+\s*(초|분|시간|시|일|주|개월|sec|min|hour|hr|day|week|ago|am|pm)|오전|오후/i;
const MAX_LABEL = 40;
export const RESTART_DIFFS_MAX = 3;

export class RestartDiff {
  private readonly last = new Map<string, string>();
  private before: Map<string, string> | undefined;

  /** 화면마다 부른다. 재시작 뒤 처음 다시 보인 글의 숫자가 다르면 그 줄들을 돌려준다 */
  see(root: SemanticNode, hide: (s: string) => string): string[] {
    const now = new Map<string, string | undefined>(); // 한 화면에 같은 모양이 둘이면 무엇이 무엇인지 몰라 보지 않는다
    const walk = (n: SemanticNode): void => {
      const t = (n.name ?? n.text)?.trim();
      if (t && t.length <= MAX_LABEL && /\d/.test(t) && /\p{L}{2}/u.test(t) && !DRIFTS.test(t) && hide(t) === t) {
        const key = t.replace(/\d[\d,.]*/g, '#');
        const had = now.get(key);
        now.set(key, now.has(key) && had !== t ? undefined : t);
      }
      for (const c of n.children ?? []) walk(c);
    };
    walk(root);
    const lines: string[] = [];
    for (const [key, t] of now) {
      if (t === undefined) continue;
      const old = this.before?.get(key);
      if (old !== undefined) { this.before!.delete(key); if (old !== t && lines.length < RESTART_DIFFS_MAX) lines.push(`"${old}" → "${t}"`); }
      this.last.set(key, t);
    }
    return lines;
  }

  /** 앱을 다시 띄웠다 */
  restarted(): void { this.before = new Map(this.last); }
}
