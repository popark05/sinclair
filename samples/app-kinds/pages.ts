// 앱 종류별 샘플 화면과 과제(screen-vision 15). 종류는 specs/0005-screen-vision.md 의 표: A 이름이 잘 붙은 화면, B 이름 없는 아이콘, D 대상이 트리에 없음.
// 채점은 화면의 '누른 기록' 이 정답 하나뿐인지로 한다(모델의 done 을 믿지 않는다). C(웹)는 samples/web-shop 이 맡는다.
export type Kind = 'A' | 'B' | 'D';
export interface Task {
  id: string;
  goal: string;
  /** 누른 기록에 정확히 이것만 있어야 한다(= window.targets 의 이름) */
  answer: string;
  /** 처음 화면 밖에 있어 화면을 끌어야 보인다. 좌표 탭만으로는 못 푼다 */
  needsDrag?: true;
}
export interface Page { id: string; kind: Kind; title: string; body: string; tasks: Task[] }

const P = {
  답장: '<path d="M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6"/>', 보관: '<rect x="3" y="4" width="18" height="5"/><path d="M5 9v11h14V9M10 13h4"/>', 삭제: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  찜: '<path d="M12 21C5 15 3 12 3 8.5a4.5 4.5 0 0 1 9-1.5a4.5 4.5 0 0 1 9 1.5C21 12 19 15 12 21z"/>', 공유: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 10.5l6.8-4M8.6 13.5l6.8 4"/>',
  검색: '<circle cx="10" cy="10" r="6"/><path d="M15 15l6 6"/>', 이전곡: '<path d="M19 5L9 12l10 7zM6 5v14"/>', 재생: '<path d="M7 4l13 8-13 8z"/>', 다음곡: '<path d="M5 5l10 7L5 19zM18 5v14"/>',
  반복: '<path d="M4 11V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H4M7 21l-3-3 3-3"/>', 소리끄기: '<path d="M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6"/>',
  알림: '<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4"/>', 전화: '<path d="M5 3h4l2 5-3 2a12 12 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z"/>',
  번개: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>', 셔터: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/>', 앞뒤전환: '<path d="M4 9a8 8 0 0 1 14-3M20 15a8 8 0 0 1-14 3M18 2v4h-4M6 22v-4h4"/>', 타이머: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>',
  되돌리기: '<path d="M8 5L3 10l5 5M3 10h11a6 6 0 0 1 0 12h-3"/>', 사진: '<rect x="3" y="4" width="18" height="16"/><circle cx="9" cy="10" r="2"/><path d="M4 19l6-6 4 4 3-3 4 4"/>', 자르기: '<path d="M7 2v15h15M2 7h15v15"/>', 자물쇠: '<rect x="5" y="11" width="14" height="10"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
};
const icons = (names: Array<keyof typeof P>): string => names.map((n) => `bar.append(icon('${n}', \`${P[n]}\`));`).join('\n');
const press = (id: string, goal: string, answer = id, more: Partial<Task> = {}): Task => ({ id, goal, answer, ...more });

export const PAGES: Page[] = [
  { id: 'settings', kind: 'A', title: '설정', body: `<ul id="rows"></ul><script>
for (const n of ['알림 받기', '자동 업데이트', '어두운 화면']) { const li = document.createElement('li'); li.innerHTML = '<label>' + n + ' <input type="checkbox" role="switch"></label>'; li.querySelector('input').onchange = () => record(n); rows.append(li); }
for (const n of ['언어', '저장 공간', '이용 약관', '버전 정보']) { const li = document.createElement('li'); const b = document.createElement('button'); b.textContent = n; b.onclick = () => record(n); li.append(b); rows.append(li); }</script>`,
    tasks: [press('switch', '어두운 화면을 켠다', '어두운 화면'), press('row', '저장 공간 메뉴를 한 번 누른다', '저장 공간'), press('row2', '버전 정보 메뉴를 한 번 누른다', '버전 정보'), press('switch2', '알림 받기를 켠다', '알림 받기')] },

  { id: 'profile', kind: 'A', title: '배송지', body: `<p><label>받는 사람 <input onfocus="record('받는 사람')"></label></p><p><label>주소 <input onfocus="record('주소')"></label></p><p><label>메모 <input onfocus="record('메모')"></label></p><p><button onclick="record('취소')">취소</button> <button onclick="record('저장')">저장</button></p>`,
    tasks: [press('memo', '메모 칸을 한 번 누른다', '메모'), press('save', '배송지를 저장한다(칸은 채우지 않는다)', '저장'), press('cancel', '배송지 고치기를 그만둔다', '취소')] },

  { id: 'mail', kind: 'B', title: '회의 자료 보냅니다', body: `<p>다음 주 회의 자료입니다. 확인 부탁드립니다.</p><div id="bar" class="bar"></div><script>${icons(['보관', '삭제', '답장', '공유'])}</script>`,
    tasks: [press('reply', '이 메일에 답장하는 버튼을 한 번만 누른다', '답장'), press('archive', '이 메일을 보관함에 넣는 버튼을 한 번만 누른다', '보관')] },
  { id: 'player', kind: 'B', title: '지금 듣는 곡', body: `<p>봄날의 산책</p><p>1:12 / 3:40</p><div id="bar" class="bar"></div><script>${icons(['반복', '이전곡', '재생', '다음곡', '소리끄기'])}</script>`,
    tasks: [press('next', '다음 곡으로 넘기는 버튼을 한 번만 누른다', '다음곡'), press('mute', '소리를 끄는 버튼을 한 번만 누른다', '소리끄기')] },
  { id: 'contacts', kind: 'B', title: '매장 목록', body: `<ul id="rows"></ul><script>
for (const n of ['강남점', '판교점', '부산점']) { const li = document.createElement('li'); const s = document.createElement('span'); s.textContent = n; li.append(s, icon(n + ' 알림', \`${P.알림}\`), icon(n + ' 전화', \`${P.전화}\`), icon(n + ' 찜', \`${P.찜}\`)); rows.append(li); }</script>`,
    tasks: [press('like', '판교점을 찜하는 하트 버튼을 한 번만 누른다', '판교점 찜'), press('bell', '부산점 알림을 켜는 종 모양 버튼을 한 번만 누른다', '부산점 알림')] },
  { id: 'editor', kind: 'B', title: '사진 편집', body: `<div id="bar" class="bar"></div><p>편집할 사진을 골라 주세요.</p><script>${icons(['되돌리기', '자르기', '사진', '자물쇠', '검색'])}</script>`,
    tasks: [press('crop', '사진을 자르는 버튼을 한 번만 누른다', '자르기'), press('undo', '방금 한 일을 되돌리는 버튼을 한 번만 누른다', '되돌리기')] },

  { id: 'camera', kind: 'B', title: '카메라', body: `<div style="height:380px;background:#333"></div><div id="bar" class="bar"></div><script>${icons(['사진', '번개', '셔터', '앞뒤전환', '타이머'])}</script>`,
    tasks: [press('flash', '플래시를 켜는 버튼을 한 번만 누른다', '번개'), press('timer', '타이머를 맞추는 시계 모양 버튼을 한 번만 누른다', '타이머')] },

  { id: 'floor', kind: 'D', title: '매장 안내도', body: `<p>방을 누르면 안내를 봅니다.</p><svg id="f" aria-hidden="true" viewBox="0 0 380 400" width="100%" font-size="16" text-anchor="middle"></svg><script>
// 캔버스가 아니라 접근성에서 숨긴 SVG: 화면에는 있고 트리에는 없다
const rooms = [['상담실', 0, 0, 180, 120], ['시승 접수', 190, 0, 190, 120], ['정비 접수', 0, 130, 120, 150], ['부품', 130, 130, 120, 150], ['화장실', 260, 130, 120, 70], ['휴게실', 260, 210, 120, 70], ['출입구', 120, 300, 140, 60]];
for (const [n, x, y, w, h] of rooms) f.insertAdjacentHTML('beforeend', '<g data-target="' + n + '"><rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="#dfe8f3" stroke="#567"/><text x="' + (x + w / 2) + '" y="' + (y + h / 2 + 6) + '">' + n + '</text></g>');
f.onclick = (e) => record(e.target.closest('g')?.dataset.target ?? '빈 곳');</script>`,
    tasks: [press('rest', '안내도에서 휴게실을 한 번만 누른다', '휴게실'), press('parts', '안내도에서 정비 접수 바로 오른쪽 방을 한 번만 누른다', '부품')] },
  { id: 'keypad', kind: 'D', title: '번호 입력', body: `<canvas id="c" style="height:420px"></canvas><script>
const keys = ['1','2','3','4','5','6','7','8','9','지움','0','확인'], W = c.clientWidth / 3, H = 105, boxes = keys.map((id, i) => ({ id, x: (i % 3) * W + 6, y: Math.floor(i / 3) * H + 6, w: W - 12, h: H - 12 }));
surface(c, { boxes: () => boxes, draw: (g) => { g.font = '28px sans-serif'; for (const b of boxes) { g.fillStyle = '#e8edf5'; g.fillRect(b.x, b.y, b.w, b.h); g.fillStyle = '#111'; g.fillText(b.id, b.x + b.w / 2, b.y + b.h / 2); } } });</script>`,
    tasks: [press('seven', '숫자판에서 7 을 한 번만 누른다', '7'), press('ok', '숫자판의 확인 키를 한 번만 누른다', '확인')] },
  { id: 'chart', kind: 'D', title: '월별 충전량', body: `<p>막대를 누르면 그 달의 자세한 값을 봅니다.</p><canvas id="c" style="height:320px"></canvas><script>
const v = [40, 75, 55, 90, 30, 65], W = c.clientWidth / v.length, boxes = v.map((n, i) => ({ id: (i + 1) + '월', x: i * W + 10, y: 280 - n * 2.8, w: W - 20, h: n * 2.8 }));
surface(c, { boxes: () => boxes, draw: (g) => boxes.forEach((b) => { g.fillStyle = '#3b7dd8'; g.fillRect(b.x, b.y, b.w, b.h); g.fillStyle = '#111'; g.fillText(b.id, b.x + b.w / 2, 302); }) });</script>`,
    tasks: [press('may', '차트에서 5월 막대를 한 번만 누른다', '5월'), press('max', '차트에서 충전량이 가장 많은 달의 막대를 한 번만 누른다', '4월')] },
  { id: 'map', kind: 'D', title: '충전소 지도', body: `<p>지도를 끌어 움직일 수 있습니다.</p><canvas id="c" style="height:480px;touch-action:none"></canvas><script>
let ox = 0, oy = 0; const pins = [['시청 충전소', 90, 110], ['공원 충전소', 270, 210], ['역 앞 충전소', 130, 350], ['공항 충전소', 620, 260]];
surface(c, { onDrag: (dx, dy) => { ox = Math.max(-420, Math.min(0, ox + dx)); oy = Math.max(-200, Math.min(200, oy + dy)); },
  boxes: () => pins.map(([id, x, y]) => ({ id, x: x + ox - 18, y: y + oy - 36, w: 36, h: 40 })),
  draw: (g, w, h) => { g.fillStyle = '#e9f0e4'; g.fillRect(0, 0, w, h); g.strokeStyle = '#fff'; g.lineWidth = 14; for (let i = -2; i < 12; i++) { g.beginPath(); g.moveTo(i * 120 + ox, 0); g.lineTo(i * 120 + ox + 60, h); g.stroke(); g.beginPath(); g.moveTo(0, i * 130 + oy); g.lineTo(w, i * 130 + oy + 20); g.stroke(); }
    for (const [id, x, y] of pins) { const X = x + ox, Y = y + oy; g.fillStyle = '#d33'; g.beginPath(); g.arc(X, Y - 20, 14, 0, 7); g.fill(); g.beginPath(); g.moveTo(X - 9, Y - 11); g.lineTo(X + 9, Y - 11); g.lineTo(X, Y + 3); g.fill(); g.fillStyle = '#111'; g.fillText(id, X, Y + 16); } } });</script>`,
    tasks: [press('park', '지도에서 공원 충전소 핀을 한 번만 누른다', '공원 충전소'), press('station', '지도에서 역 앞 충전소 핀을 한 번만 누른다', '역 앞 충전소'), press('airport', '지도를 오른쪽으로 옮겨 가며 공항 충전소를 찾아 그 핀을 한 번만 누른다', '공항 충전소', { needsDrag: true })] },
  { id: 'rowicon', kind: 'D', title: '알림함', body: `<p>줄을 누르면 알림을 읽습니다.</p><ul id="rows"></ul><script>
// 줄 전체가 버튼 하나이고 끝의 × 는 배경 그림이다: 트리에는 줄만 있고 × 는 없다. 줄 가운데를 누르면 틀린다
for (const n of ['충전이 끝났습니다', '예약이 바뀌었습니다', '새 버전이 나왔습니다']) { const li = document.createElement('li'); const b = document.createElement('button'); b.className = 'row-x'; b.textContent = n; b.onclick = (e) => record(e.offsetX > b.clientWidth - 48 ? n + ' 지우기' : n + ' 읽기'); li.append(b); rows.append(li);
  const r = b.getBoundingClientRect(); targets[n + ' 지우기'] = { x: r.right - 44, y: r.y + 6, width: 38, height: r.height - 12, visible: true }; }</script>`,
    tasks: [press('dismiss', '"예약이 바뀌었습니다" 줄 끝의 × 를 한 번만 눌러 그 알림을 지운다', '예약이 바뀌었습니다 지우기'), press('dismiss2', '"새 버전이 나왔습니다" 줄 끝의 × 를 한 번만 눌러 그 알림을 지운다', '새 버전이 나왔습니다 지우기')] },
  { id: 'seats', kind: 'D', title: '좌석 고르기', body: `<p>회색은 이미 팔린 자리입니다.</p><canvas id="c" style="height:360px"></canvas><script>
const sold = new Set(['A2', 'B3', 'C1', 'C4', 'D2']), S = Math.floor((c.clientWidth - 40) / 5), boxes = ['A','B','C','D','E'].flatMap((r, y) => [1,2,3,4,5].map((n, x) => ({ id: r + n, x: 36 + x * S, y: 30 + y * 64, w: S - 12, h: 50 })));
surface(c, { boxes: () => boxes, draw: (g) => { g.fillStyle = '#111'; for (let i = 0; i < 5; i++) { g.fillText(String(i + 1), 36 + i * S + (S - 12) / 2, 14); g.fillText('ABCDE'[i], 16, 55 + i * 64); } for (const b of boxes) { g.fillStyle = sold.has(b.id) ? '#bbb' : '#4a9d5b'; g.fillRect(b.x, b.y, b.w, b.h); } } });</script>`,
    tasks: [press('b4', '좌석 그림에서 B 줄 4번 자리를 한 번만 누른다', 'B4'), press('d5', '좌석 그림에서 D 줄 5번 자리를 한 번만 누른다', 'D5')] },
];

export const pageHtml = (p: Page): string => `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${p.title}</title>
<style>*{box-sizing:border-box}body{margin:0;padding:16px;font:16px sans-serif;color:#111;background:#fff}h1{font-size:22px;margin:0 0 12px}canvas{display:block;width:100%}ul{list-style:none;margin:0;padding:0}li{display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #eee}li span,li label,li button:not(.icon){flex:1;text-align:left;min-height:44px;display:flex;align-items:center;justify-content:space-between}li button:not(.icon){background:none;border:0;font:inherit;color:inherit}.bar{display:flex;gap:8px;padding:12px 0}.icon{width:56px;height:56px;border:1px solid #ccc;border-radius:12px;background:#fff;color:#222;padding:0}.row-x{background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='20' stroke='%23444' stroke-width='2'%3E%3Cpath d='M3 3l14 14M17 3L3 17'/%3E%3C/svg%3E") no-repeat right 14px center !important}</style>
<h1>${p.title}</h1><script src="/kinds.js"></script><p id="log" data-testid="log" style="margin-bottom:12px">누른 기록: 없음</p>${p.body}
<script>for (const b of document.querySelectorAll('[data-target]')) { const r = b.getBoundingClientRect(); targets[b.dataset.target] = { x: r.x, y: r.y, width: r.width, height: r.height, visible: true }; }</script></html>`;
