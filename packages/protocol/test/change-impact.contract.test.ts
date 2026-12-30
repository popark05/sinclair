// 변경 영향 형식(spec 0010): graph-impact 가 쓴 파일을 그래프 화면·Studio 가 읽는다.
import { describe, expect, it } from 'vitest';
import { CHANGE_IMPACT_SCHEMA, parseChangeImpact, type ChangeImpact } from '../src/index.ts';

const impact = (): ChangeImpact => ({
  schema: CHANGE_IMPACT_SCHEMA, base: 'HEAD~1', head: 'HEAD', changed: ['a/B.kt', 'README.md'],
  screens: [
    { id: 's2', title: '설정', level: 'high', path: ['설정'], reachable: true, reasons: [{ file: 'a/B.kt', module: 'a', level: 'high', evidence: ['설정', '정보'] }, { file: 'a/B.kt', module: 'a', level: 'low', evidence: ['설정'], via: 'app', weak: true }] },
    { id: 's1', title: '', level: 'medium', path: [], reachable: true, reasons: [{ file: 'app/N.kt', module: 'app', level: 'medium', evidence: [], shell: true }] },
  ],
  unmapped: [], ignored: ['README.md'], wholeApp: [],
});
const errorsAfter = (edit: (v: any) => void): string => { const v = impact(); edit(v); const r = parseChangeImpact(v); return r.ok ? '' : r.errors.join('\n'); };

describe('변경 영향 계약', () => {
  it('올바른 것은 JSON 을 거쳐도 그대로 읽힌다', () => { expect(parseChangeImpact(JSON.parse(JSON.stringify(impact())))).toEqual({ ok: true, value: impact() }); });

  it.each<[string, (v: any) => void, RegExp]>([
    ['다른 판', (v) => { v.schema = 'ci-2'; }, /schema/],
    ['모르는 필드', (v) => { v.note = 1; }, /note: 모르는 필드/],
    ['근거의 모르는 필드', (v) => { v.screens[0].reasons[0].score = 1; }, /score: 모르는 필드/],
    ['모르는 단계', (v) => { v.screens[0].level = ''; }, /screens\[0\]\.level/],
    ['화면 id 가 아닌 것', (v) => { v.screens[0].id = '../s2'; }, /화면 id 여야/],
    ['같은 화면 둘', (v) => { v.screens[1].id = 's2'; }, /같은 화면이 둘/],
    ['근거 없는 화면', (v) => { v.screens[0].reasons = []; }, /근거가 하나는/],
    ['true 가 아닌 표시', (v) => { v.screens[1].reasons[0].shell = false; }, /shell: true 이거나/],
    ['기준 없는 것', (v) => { v.base = ''; }, /base/],
    ['글자가 아닌 파일', (v) => { v.unmapped = [1]; }, /unmapped/],
    ['빠진 목록', (v) => { delete v.wholeApp; }, /wholeApp/],
  ])('%s 는 거부한다', (_n, edit, want) => { expect(errorsAfter(edit)).toMatch(want); });

  it.each([null, [], 'x', {}])('객체가 아니거나 빈 것은 거부한다: %j', (v) => { expect(parseChangeImpact(v).ok).toBe(false); });
});
