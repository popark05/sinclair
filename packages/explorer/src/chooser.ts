// 모델에게 다음 조작을 묻는다. 규칙은 화면이 무엇을 하는 곳인지 몰라 설정 창의 선택지를 하나씩 다 누르기도 한다.
// 모델은 탐색이 내놓은 조작 가운데서만 고른다. 어떤 모델을 어떻게 부르는지는 ask 를 주는 쪽이 정한다(이 패키지는 모델을 모른다).
import { OUTSIDE_APP, type SemanticNode } from '@sinclair/protocol';
import type { ChoiceContext, Choose } from './explore.ts';

export const CHOICE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['action', 'reason'],
  properties: { action: { type: 'integer', description: '고른 조작의 번호' }, reason: { type: 'string', description: '왜 골랐는지 한 문장' } },
};

/** 질문 하나를 묻고 CHOICE_SCHEMA 에 맞는 답을 받는다. root 는 지금 화면(가리고 줄이는 일은 부르는 쪽) */
export type AskModel = (question: string, root: SemanticNode, schema: Record<string, unknown>) => Promise<unknown>;

const MAX_LISTED = 40;
const GUIDE = `앱을 돌며 서로 다른 화면을 정해진 조작 수 안에서 되도록 많이 찾는 중이다. 찾은 화면은 나중에 코드가 바뀌었을 때 다시 확인한다.
아래 "해 보지 않은 조작" 가운데, 아직 못 본 화면이나 상태를 열 것 같은 하나를 고른다. value 가 아니라 action 에 번호를, reason 에 한 문장 이유를 적는다.
- 같은 화면의 설정만 바꾸는 것보다 새로운 곳으로 가는 것(목록 항목, 탭, 메뉴, 앱 안 링크)을 고른다.
- 같은 종류가 되풀이되면 하나면 충분하다. 기사 하나를 열어 봤으면 다른 기사는 대개 새 화면이 아니다.
- 먼저 골라야 넘어가는 흐름이 있다(항목을 고른 뒤 완료). 넘어갈 버튼이 꺼져 있으면 그것을 켜는 것을 고른다.
- 입력은 칸마다 한 번이면 된다. 방금 한 것을 되돌리는 것(저장 취소)은 이미 본 상태로 간다.
- 앱을 나가는 것(외부 링크, 공유)과 되돌릴 수 없는 것(삭제, 로그아웃, 결제, 전송)은 다른 것이 없을 때도 고르지 않는다. 뒤로는 마지막에 고른다.`;

function question({ graph, screen, untried }: ChoiceContext): string {
  const title = (id: string): string => (id === OUTSIDE_APP ? '앱 밖' : `${id} '${graph.screens.find((s) => s.id === id)?.title ?? ''}'`);
  const tried = screen.tried.slice(-MAX_LISTED).map((id) => {
    const to = graph.moves.find((m) => m.from === screen.id && m.action === id)?.to;
    return `- ${screen.actions.find((a) => a.id === id)?.label ?? id}: ${to ? `${title(to)} 로 감` : '이 화면에 머묾'}`;
  });
  const found = graph.screens.slice(0, MAX_LISTED).map((s) => `- ${title(s.id)}: ${s.visits}번 봄, 해 보지 않은 조작 ${s.actions.length - s.tried.length}개`);
  return [
    GUIDE, '', `앱: ${graph.app.name ?? graph.app.id ?? ''}. 지금까지 조작 ${graph.steps}번. 지금 화면: ${title(screen.id)}`,
    '', '이 화면에서 해 본 조작:', ...(tried.length ? tried : ['- 없음']), '', '찾은 화면:', ...found,
    '', '해 보지 않은 조작:', ...untried.slice(0, MAX_LISTED).map((a, i) => `${i + 1}. [${a.tool}] ${a.label.slice(0, 80)}`),
  ].join('\n');
}

export function modelChooser(options: { ask: AskModel; log?: (line: string) => void; /** 규칙으로 넘어가지 않고 멈출 오류(자격 증명 없음 등) */ fatal?: (err: unknown) => boolean }): Choose & { readonly calls: number; readonly failures: number } {
  const log = options.log ?? (() => {});
  const count = { calls: 0, failures: 0 };
  const choose: Choose = async (c) => {
    count.calls++;
    try {
      const { action, reason } = (await options.ask(question(c), c.root, CHOICE_SCHEMA)) as { action?: unknown; reason?: unknown };
      const picked = Number.isInteger(action) ? c.untried.slice(0, MAX_LISTED)[(action as number) - 1] : undefined;
      if (!picked) throw new Error(`내놓지 않은 번호: ${String(action)}`);
      log(`    모델: '${picked.label}' (${String(reason ?? '')})`);
      return picked;
    } catch (err) {
      if (options.fatal?.(err)) throw err;
      // 실패 하나로 탐색이 멈추지 않는다: 이번 조작은 규칙이 고른다
      if (count.failures++ === 0) log(`모델이 고르지 못해 이번 조작은 규칙으로 정함: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  };
  return Object.defineProperties(choose, { calls: { get: () => count.calls }, failures: { get: () => count.failures } }) as Choose & { calls: number; failures: number };
}
