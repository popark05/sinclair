// 읽은 결과 채점(모델 없음). 두 방법의 답을 같은 꼴(글과 가운데 점)로 받아 같은 규칙으로 센다.
// 찾음: 글이 정답과 같고 그 가운데 점이 정답 상자 안에 있다. 탐색에서는 그 점을 누르므로, 글만 맞고 자리가 틀리면 찾은 것이 아니다.
import { say, type Item, type Lang, type Screen } from './screens.ts';
/** x·y 는 화면 너비와 높이를 1 로 본 자리. kind 가 icon 이면 글이 아니라 그림을 보고 붙인 이름 */
export interface Read { kind: 'text' | 'icon'; text: string; x: number; y: number }
export interface Score { buttons: number; buttonsOf: number; labels: number; labelsOf: number; icons: number; iconsOf: number; misread: string[]; missed: string[]; invented: string[] }

/** 대소문자, 띄어쓰기, 구두점은 보지 않는다 */
export const plain = (t: string): string => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** 아이콘은 뜻이 통하는 이름이면 맞다. 정답 이름 → 받아들이는 말(영어와 한국어 모두) */
const MEANS: Record<string, string[]> = {
  Settings: ['setting', 'gear', 'option', '설정', '톱니'], Search: ['search', 'find', 'magnif', 'zoom', '찾기', '검색', '돋보기'], Back: ['back', 'left', 'previous', '뒤로', '이전', '왼쪽'], Cart: ['cart', 'basket', '장바구니', '카트'],
  Like: ['like', 'heart', 'favorite', 'favourite', 'wish', 'love', '찜', '하트', '좋아'], Close: ['close', 'dismiss', 'cancel', 'exit', '닫기', '취소'], Delete: ['delete', 'trash', 'bin', 'remove', 'discard', '지우', '삭제', '휴지통'], 'Zoom in': ['zoomin', 'add', 'plus', '확대', '더하기', '추가'],
};
const inside = (i: Item, r: Read, v: { width: number; height: number }): boolean => { const x = r.x * v.width, y = r.y * v.height; return x >= i.x && x < i.x + i.w && y >= i.y && y < i.y + i.h; };

export function score(s: Screen, lang: Lang, reads: Read[], v: { width: number; height: number }): Score {
  const out: Score = { buttons: 0, buttonsOf: 0, labels: 0, labelsOf: 0, icons: 0, iconsOf: 0, misread: [], missed: [], invented: [] };
  for (const i of s.items) {
    const want = say(i.text, lang), here = reads.filter((r) => inside(i, r, v));
    if (i.kind === 'icon') { out.iconsOf++; const words = MEANS[say(i.text, 'en')] ?? []; if (here.some((r) => words.some((w) => plain(r.text).includes(w)))) out.icons++; else out.missed.push(`그림 ${want}`); continue; }
    if (i.tap) out.buttonsOf++; else out.labelsOf++;
    if (here.some((r) => plain(r.text) === plain(want))) { if (i.tap) out.buttons++; else out.labels++; }
    else if (here.length) out.misread.push(`${want} → ${here.map((r) => r.text).join(' / ')}`); else out.missed.push(want);
  }
  // 어느 정답 자리에도 들지 않는 답: 없는 것을 지어냈거나 자리가 크게 틀렸다
  out.invented = reads.filter((r) => !s.items.some((i) => inside(i, r, v))).map((r) => r.text);
  return out;
}
export const total = (all: Score[]): Omit<Score, 'misread' | 'missed' | 'invented'> & { misread: number; missed: number; invented: number } => {
  const sum = (f: (s: Score) => number): number => all.reduce((n, s) => n + f(s), 0);
  return { buttons: sum((s) => s.buttons), buttonsOf: sum((s) => s.buttonsOf), labels: sum((s) => s.labels), labelsOf: sum((s) => s.labelsOf), icons: sum((s) => s.icons), iconsOf: sum((s) => s.iconsOf), misread: sum((s) => s.misread.length), missed: sum((s) => s.missed.length), invented: sum((s) => s.invented.length) };
};
/** 읽기 하나의 기록. 두 방법이 같은 꼴로 쓴다: <방법>.json 은 Reading[] */
export interface Reading { screen: string; lang: Lang; rep: number; ms: number; reads: Read[]; input?: number; output?: number }
