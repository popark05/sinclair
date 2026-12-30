// 질의와 조작 → 러너 테스트 코드 한 줄. 화면별 테스트(screen-tests)와 Studio 의 세션 내보내기가 같은 글을 쓴다.
import type { GraphQuery } from '@sinclair/protocol';
import type { PathStep } from './path.ts';

export const js = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}'`;
/** 주석·제목 한 줄: 줄바꿈이 코드로 새지 않게. 제목의 @ 는 태그로 읽힌다 */
export const line = (s: string): string => s.replace(/[\s\u2028\u2029]+/g, ' ').trim().slice(0, 80);

export function queryCode(q: GraphQuery): string {
  const near = q.near ? `near: { label: ${js(q.near.label)}, up: ${q.near.up}${q.near.offset !== undefined ? `, offset: ${q.near.offset}` : ''} }` : '';
  const exact = q.exact ? 'exact: true' : '';
  const options = (...parts: string[]): string => { const p = parts.filter(Boolean); return p.length ? `, { ${p.join(', ')} }` : ''; };
  const code = q.testId !== undefined ? `screen.getByTestId(${js(q.testId)})`
    : q.role !== undefined ? `screen.getByRole(${js(q.role)}${options(q.name !== undefined ? `name: ${js(q.name)}` : '', q.name !== undefined ? exact : '', near)})`
    : q.name !== undefined ? `screen.getByLabel(${js(q.name)}${options(exact)})`
    : q.text !== undefined ? `screen.getByText(${js(q.text)}${options(exact)})`
    : `screen.getByPlaceholder(${js(q.placeholder ?? '')})`;
  return q.nth !== undefined ? `${code}.nth(${q.nth})` : code;
}

/** 길의 한 걸음을 코드로. type 뒤의 Enter 는 넣지 않는다(press 는 부르는 쪽이 정한다) */
export const stepCode = (s: PathStep): string => `${queryCode(s.find)}.${s.tool === 'type' ? `type(${js(s.text ?? '')})` : s.tool === 'scrollIntoView' ? 'scrollIntoView()' : 'tap()'}`;
