// 모든 화면이 쓰는 공통: 누른 기록(채점용 글)과 정답 자리(window.targets, CSS px). 정답 자리는 화면에도 트리에도 나오지 않는다.
const log = [];
window.targets = {};
window.record = (name) => { log.push(name); document.getElementById('log').textContent = `누른 기록: ${log.join(', ')}`; };
/** 이름 없는 아이콘 버튼: svg 는 aria-hidden 이라 접근성 이름이 없다 */
window.icon = (id, path, onTap = () => record(id)) => {
  const b = document.createElement('button');
  b.className = 'icon';
  b.innerHTML = `<svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${path}</svg>`;
  b.onclick = (e) => { e.stopPropagation(); onTap(); };
  b.dataset.target = id;
  return b;
};
/** 캔버스: 그리기와 누르기를 같은 상자 목록으로. 상자 밖을 누르면 '빈 곳'. 끌면(6px 넘게) 누름이 아니다 */
window.surface = (canvas, { draw, boxes, onDrag, onHit = record }) => {
  const g = canvas.getContext('2d'), r = devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * r; canvas.height = h * r; g.scale(r, r);
  const paint = () => {
    g.clearRect(0, 0, w, h); g.font = '16px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; draw(g, w, h);
    const at = canvas.getBoundingClientRect();
    for (const b of boxes()) window.targets[b.id] = { x: at.x + b.x, y: at.y + b.y, width: b.w, height: b.h, visible: b.x >= 0 && b.y >= 0 && b.x + b.w <= w && b.y + b.h <= h };
  };
  let from;
  canvas.onpointerdown = (e) => { from = { x: e.offsetX, y: e.offsetY, lx: e.offsetX, ly: e.offsetY, moved: false }; canvas.setPointerCapture(e.pointerId); };
  canvas.onpointermove = (e) => {
    if (!from) return;
    if (Math.hypot(e.offsetX - from.x, e.offsetY - from.y) > 6) from.moved = true;
    if (from.moved && onDrag) { onDrag(e.offsetX - from.lx, e.offsetY - from.ly); from.lx = e.offsetX; from.ly = e.offsetY; paint(); }
  };
  canvas.onpointerup = (e) => {
    const moved = from?.moved; from = undefined;
    if (moved) return;
    onHit(boxes().find((b) => e.offsetX >= b.x && e.offsetX < b.x + b.w && e.offsetY >= b.y && e.offsetY < b.y + b.h)?.id ?? '빈 곳'); paint();
  };
  paint();
};
