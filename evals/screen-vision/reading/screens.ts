// 글을 읽는 두 방법(mirage 와 Claude)을 견줄 지어낸 화면. 배치 6개를 영어와 한국어로 그려 12장이다. 캔버스 하나에 다 그려 접근성 트리에는 아무것도 없다(spec 0005 의 종류 D).
// 정답(글과 자리)은 여기서 정해지고 결과를 본 뒤에 고치지 않는다. 실제 앱의 이름과 화면은 쓰지 않는다.
export type Lang = 'en' | 'ko';
export const LANGS: Lang[] = ['en', 'ko'];
export const VIEWPORT = { width: 412, height: 800 };
type Both = string | [en: string, ko: string];
/** text: 글(누르는 것과 읽기만 하는 것), icon: 글이 없는 그림 버튼 */
export interface Item { kind: 'text' | 'icon'; text: Both; tap?: true; x: number; y: number; w: number; h: number; px?: number; ink?: string; fill?: string; path?: string; align?: 'left' | 'center' }
export interface Screen { id: string; what: string; back: 'light' | 'dark' | 'city' | 'map' | 'dimmed'; items: Item[] }

const GEAR = 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8M12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3', HEART = 'M12 21C5 15 3 12 3 8.5a4.5 4.5 0 0 1 9-1.5a4.5 4.5 0 0 1 9 1.5C21 12 19 15 12 21z';
const LENS = 'M10 4a6 6 0 1 0 0 12a6 6 0 0 0 0-12M15 15l6 6', CART = 'M2 4h3l3 11h10l3-8H7M9 20h1M17 20h1', BACK = 'M9 5L3 12l6 7M3 12h18', CROSS = 'M5 5l14 14M19 5L5 19', PLUS = 'M12 4v16M4 12h16', BIN = 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13';
const button = (text: Both, x: number, y: number, w: number, h: number, px: number, fill: string, ink: string): Item => ({ kind: 'text', text, tap: true, x, y, w, h, px, fill, ink, align: 'center' });
const label = (text: Both, x: number, y: number, w: number, px: number, ink: string): Item => ({ kind: 'text', text, x, y, w, h: Math.max(24, px + 10), px, ink, align: 'left' });
const icon = (name: Both, x: number, y: number, path: string, ink: string, size = 48): Item => ({ kind: 'icon', text: name, tap: true, x, y, w: size, h: size, path, ink });

export const SCREENS: Screen[] = [
  { id: 'menu', what: '게임 첫 화면: 큰 글자 버튼', back: 'dark', items: [
    label(['Island Harbor', '섬마을 항구'], 90, 90, 260, 34, '#ffe9b0'),
    ...([['New game', '새 게임'], ['Continue', '이어하기'], ['Load game', '불러오기'], ['Options', '설정'], ['Credits', '만든 사람들'], ['Quit', '나가기']] as Both[]).map((t, i) => button(t, 86, 230 + i * 74, 240, 54, 20, '#2f5d73', '#ffffff')),
    label(['Version 2.14', '버전 2.14'], 16, 764, 140, 12, '#9fb4bd')] },
  { id: 'city', what: '전략 게임의 진행 화면: 작은 숫자와 그림 버튼', back: 'city', items: [
    label(['Gold 1,250', '금화 1,250'], 16, 18, 120, 15, '#ffffff'), label(['Food 86', '식량 86'], 156, 18, 90, 15, '#ffffff'), label(['Turn 24', '24번째 차례'], 268, 18, 90, 15, '#ffffff'),
    icon(['Settings', '설정'], 352, 56, GEAR, '#ffffff'), icon(['Search', '찾기'], 352, 116, LENS, '#ffffff'),
    label(['Harbor', '항구'], 70, 300, 80, 14, '#ffffff'), label(['Sawmill', '제재소'], 230, 390, 80, 14, '#ffffff'), label(['Town hall', '마을 회관'], 120, 480, 90, 14, '#ffffff'),
    button(['Build', '짓기'], 16, 720, 110, 52, 17, '#8a5a2b', '#ffffff'), button(['Trade', '거래'], 138, 720, 110, 52, 17, '#8a5a2b', '#ffffff'), button(['Next turn', '차례 끝내기'], 260, 720, 136, 52, 17, '#c8442f', '#ffffff')] },
  { id: 'shop', what: '가게 목록: 줄마다 글과 값과 그림 버튼', back: 'light', items: [
    icon(['Back', '뒤로'], 8, 12, BACK, '#222222'), label(['Garden tools', '정원 도구'], 70, 22, 180, 20, '#111111'), icon(['Cart', '장바구니'], 352, 12, CART, '#222222'),
    ...([[['Watering can', '물뿌리개'], ['12,900', '12,900']], [['Small shovel', '작은 삽'], ['8,500', '8,500']], [['Work gloves', '작업 장갑'], ['4,200', '4,200']], [['Clay pot', '토분'], ['6,700', '6,700']]] as Array<[Both, Both]>).flatMap(([n, p], i) => [
      label(n, 20, 100 + i * 120, 170, 16, '#111111'), label(p, 20, 130 + i * 120, 90, 13, '#666666'), icon(['Like', '찜'], 250, 104 + i * 120, HEART, '#c0392b', 40), button(['Add', '담기'], 308, 104 + i * 120, 84, 40, 14, '#1f6f54', '#ffffff')]),
    button(['Checkout', '주문하기'], 16, 724, 380, 54, 18, '#111111', '#ffffff')] },
  { id: 'bag', what: '어두운 배경의 작은 글자 칸', back: 'dark', items: [
    label(['Backpack', '배낭'], 20, 24, 160, 22, '#f0f0f0'), icon(['Close', '닫기'], 352, 16, CROSS, '#f0f0f0'),
    ...([['Iron sword', '쇠칼'], ['Oak shield', '참나무 방패'], ['Red potion', '빨간 물약'], ['Blue potion', '파란 물약'], ['Old map', '낡은 지도'], ['Rope', '밧줄'], ['Lantern', '등불'], ['Silver key', '은 열쇠'], ['Dry bread', '마른 빵']] as Both[]).map((t, i) => button(t, 16 + (i % 3) * 128, 100 + Math.floor(i / 3) * 150, 120, 130, 13, '#3a3f4b', '#d8dde6')),
    button(['Sort', '정리'], 16, 600, 120, 46, 15, '#556070', '#ffffff'), button(['Drop', '버리기'], 148, 600, 120, 46, 15, '#556070', '#ffffff'), icon(['Delete', '지우기'], 344, 598, BIN, '#f0f0f0')] },
  { id: 'map', what: '지도: 무늬 위의 작은 이름표', back: 'map', items: [
    icon(['Search', '찾기'], 352, 16, LENS, '#222222'), icon(['Zoom in', '확대'], 352, 640, PLUS, '#222222'),
    label(['North station', '북쪽 역'], 60, 130, 110, 14, '#1b2a41'), label(['River park', '강변 공원'], 230, 210, 100, 14, '#1b4d2b'), label(['City library', '시립 도서관'], 90, 330, 110, 14, '#1b2a41'), label(['Museum', '박물관'], 270, 420, 80, 14, '#1b2a41'), label(['Old bridge', '옛 다리'], 130, 520, 100, 14, '#1b2a41'),
    button(['Directions', '길 찾기'], 16, 724, 184, 54, 17, '#1a5fb4', '#ffffff'), button(['Save place', '장소 저장'], 212, 724, 184, 54, 17, '#ffffff', '#1a5fb4')] },
  { id: 'dialog', what: '흐린 화면 위의 알림창', back: 'dimmed', items: [
    label(['Leave the voyage?', '항해를 그만둘까요?'], 60, 306, 292, 20, '#111111'), label(['Unsaved progress is lost.', '저장하지 않은 내용은 사라져요.'], 60, 350, 292, 14, '#555555'),
    button(['Stay', '계속하기'], 56, 420, 140, 50, 17, '#e6e9ee', '#111111'), button(['Leave', '그만두기'], 216, 420, 140, 50, 17, '#c8442f', '#ffffff'), icon(['Close', '닫기'], 318, 244, CROSS, '#333333', 40)] },
];
export const say = (t: Both, lang: Lang): string => (typeof t === 'string' ? t : t[lang === 'en' ? 0 : 1]);

/** 캔버스 하나뿐인 화면. 트리에서 읽을 것이 없게 제목에도 화면의 글을 넣지 않는다 */
export const readingHtml = (s: Screen, lang: Lang): string => `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>canvas</title><style>*{margin:0}canvas{display:block;width:${VIEWPORT.width}px;height:${VIEWPORT.height}px}</style><canvas id="c"></canvas><script>
const items = ${JSON.stringify(s.items.map((i) => ({ ...i, text: say(i.text, lang) })))}, back = ${JSON.stringify(s.back)}, W = ${VIEWPORT.width}, H = ${VIEWPORT.height}, r = devicePixelRatio || 1, g = c.getContext('2d');
c.width = Math.round(W * r); c.height = Math.round(H * r); g.scale(r, r);
g.fillStyle = { light: '#ffffff', dark: '#20242c', city: '#3f6b3a', map: '#e9efe2', dimmed: '#7d7d7d' }[back]; g.fillRect(0, 0, W, H);
if (back === 'city') { for (let y = 60; y < 700; y += 40) for (let x = 0; x < W; x += 52) { g.fillStyle = ['#4b7a44', '#386233', '#5a8a4e'][(x / 52 + y / 20) % 3 | 0]; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 26, y - 14); g.lineTo(x + 52, y); g.lineTo(x + 26, y + 14); g.fill(); } g.fillStyle = '#26323a'; g.fillRect(0, 0, W, 50); }
if (back === 'map') { g.strokeStyle = '#ffffff'; g.lineWidth = 12; for (let i = -3; i < 9; i++) { g.beginPath(); g.moveTo(i * 90, 0); g.lineTo(i * 90 + 120, H); g.stroke(); g.beginPath(); g.moveTo(0, i * 120); g.lineTo(W, i * 120 + 50); g.stroke(); } g.fillStyle = '#a9cbe6'; g.fillRect(0, 560, W, 46); }
if (back === 'dimmed') { g.fillStyle = '#ffffff'; g.beginPath(); g.roundRect(36, 236, 340, 260, 16); g.fill(); }
const tooWide = [];
for (const i of items) {
  if (i.fill) { g.fillStyle = i.fill; g.beginPath(); g.roundRect(i.x, i.y, i.w, i.h, 10); g.fill(); }
  if (i.kind === 'icon') { g.save(); const k = i.w * 0.55 / 24, m = i.w * 0.225; g.translate(i.x + m, i.y + m); g.scale(k, k); g.strokeStyle = i.ink; g.lineWidth = 2; g.stroke(new Path2D(i.path)); g.restore(); continue; }
  g.font = '500 ' + i.px + 'px sans-serif'; g.fillStyle = i.ink; g.textBaseline = 'middle'; g.textAlign = i.align; g.fillText(i.text, i.align === 'center' ? i.x + i.w / 2 : i.x, i.y + i.h / 2);
  const w = g.measureText(i.text).width; if (w > i.w) tooWide.push(i.text + ' ' + Math.round(w) + ' > ' + i.w);
}
// 끝까지 그렸을 때만 생긴다. 칸 안이 한 가지 색이면 그려지지 않은 것이다
const plainBox = (i) => { const d = new Uint32Array(g.getImageData(Math.ceil((i.x + 12) * r), Math.ceil((i.y + 4) * r), Math.floor((i.w - 24) * r), Math.floor((i.h - 8) * r)).data.buffer); return d.every((v) => v === d[0]); };
window.drawn = { tooWide, blank: items.filter(plainBox).map((i) => i.text) };</script></html>`;
