// 움직이는 화면에서 좌표 탭의 직전 비교(sameAround)가 헛거부·헛통과하는지(screen-vision 08). 모델 없음, 누르지 않음.
// 합성: 정답(대상이 그대로인가)을 아는 화면을 Chrome 으로. 실기: 켜서 두 장 찍고 격자 점마다 비교 — 정답은 모르고 거부 비율만. 그림은 저장하지 않는다.
// 시리얼을 주면 실기만, 없으면 합성만 잰다. 사용(리포 루트): node --experimental-transform-types .scratch/screen-vision/bench/tap-at-motion.ts <결과.json> [<시리얼> <앱 id…>]
import { writeFileSync } from 'node:fs';
import { sameAround } from '../../../packages/agent/src/tap-at.ts';
import { findBrowser, launchBrowser } from '../../../packages/engine-web/src/index.ts';
import type { Observation } from '../../../packages/protocol/src/index.ts';
import { openDevice } from './open-device.ts';
const [out, serial, ...apps] = process.argv.slice(2) as [string, string?, ...string[]];
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** 모델이 그림을 보고 답하는 동안(관문 1 중앙값 1.0~1.3초)과 넉넉한 쪽 */
const WAITS = [1200, 2500], REPEAT = 5;
const W = 412, H = 800, P = { x: 206, y: 400 };
const view = (pixels: Uint8Array, w = W, h = H): Observation => ({ root: { ref: '@w0', role: 'group', rect: { x: 0, y: 0, width: w, height: h } }, pixels }) as unknown as Observation;
// t 는 초. pin(x,y) 는 28px 핀, bg(dx) 는 도로가 있는 지도
const CASES: Array<{ id: string; ok: boolean; draw: string }> = [
  { id: '멈춘 지도', ok: true, draw: 'bg(0);pin(206,400)' },
  { id: '먼 곳의 스피너', ok: true, draw: 'bg(0);pin(206,400);spin(60,80)' },
  { id: '다른 차가 지나감(60px 밖)', ok: true, draw: 'bg(0);pin(206,400);dot(100+20*(t%10),330)' },
  { id: '핀이 숨쉬듯 커짐(±10%)', ok: true, draw: 'bg(0);pin(206,400,1+0.1*Math.sin(t*3))' },
  { id: '핀 둘레 물결', ok: true, draw: 'bg(0);wave(206,400);pin(206,400)' },
  { id: '영상 위의 고정 버튼', ok: true, draw: 'video();pin(206,400)' },
  { id: '지도가 천천히 밀림(5px/초)', ok: true, draw: 'bg(5*t);pin(206+5*t%400,400)' },
  { id: '지도가 밀림(20px/초)', ok: false, draw: 'bg(20*t);pin(206+20*t,400)' },
  { id: '지도가 밀림(60px/초)', ok: false, draw: 'bg(60*t);pin(206+60*t,400)' },
  { id: '핀이 사라짐', ok: false, draw: 'bg(0);if(!after)pin(206,400)' },
  { id: '다른 핀으로 바뀜(색)', ok: false, draw: "bg(0);pin(206,400,1,!after?'#d22':'#26c')" },
];
const html = (draw: string): string => `<body style="margin:0"><canvas id=c width=${W} height=${H}></canvas><script>const g=c.getContext('2d');let t0=performance.now();let after=false;window.reset=()=>{t0=performance.now();after=false};window.change=()=>{after=true};
const bg=d=>{g.fillStyle='#eef0e8';g.fillRect(0,0,${W},${H});g.strokeStyle='#fff';g.lineWidth=9;for(let i=-9;i<14;i++){g.beginPath();g.moveTo(i*90+d%900,0);g.lineTo(i*90+50+d%900,${H});g.stroke();g.beginPath();g.moveTo(0,i*95);g.lineTo(${W},i*95+30);g.stroke()}};
const pin=(x,y,s=1,f='#d22')=>{g.fillStyle=f;g.beginPath();g.arc(x,y,14*s,0,7);g.fill();g.fillStyle='#fff';g.beginPath();g.arc(x,y,5*s,0,7);g.fill()};
const dot=(x,y)=>{g.fillStyle='#26c';g.beginPath();g.arc(x,y,9,0,7);g.fill()};
const spin=(x,y)=>{g.strokeStyle='#26c';g.lineWidth=4;g.beginPath();g.arc(x,y,16,t*6,t*6+4);g.stroke()};
const wave=(x,y)=>{g.strokeStyle='rgba(221,34,34,.5)';g.lineWidth=3;g.beginPath();g.arc(x,y,14+(t*20)%25,0,7);g.stroke()};
const video=()=>{for(let i=0;i<10;i++)for(let j=0;j<20;j++){g.fillStyle='hsl('+((i*37+j*53+t*90)%360)+' 50% 45%)';g.fillRect(i*42,j*40,42,40)}};
let t=0;(function f(){t=(performance.now()-t0)/1000;${draw};requestAnimationFrame(f)})()</script>`;
const browser = await launchBrowser(findBrowser(process.env)!, { headless: true });
const synthetic = await Promise.all((serial ? [] : CASES).map(async (c) => {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  await page.setContent(html(c.draw));
  const row: Record<string, unknown> = { 화면: c.id, 눌러도됨: c.ok };
  for (const wait of WAITS) {
    let passed = 0;
    for (let i = 0; i < REPEAT; i++) {
      await page.evaluate('reset()'); await sleep(60 + i * 40);
      const a = await page.screenshot(); await page.evaluate('change()'); await sleep(wait); // 바뀌는 화면은 첫 장을 찍은 뒤에 바뀐다
      const b = await page.screenshot();
      if (sameAround(view(a), P, view(b), P)) passed++;
    }
    row[`통과/${REPEAT} (${wait}ms)`] = passed;
  }
  await page.close(); return row;
}));
await browser.close(); console.table(synthetic);
const device: Array<Record<string, unknown>> = [];
if (serial) {
  const { backend, close } = await openDevice(serial);
  for (const app of apps) {
    await backend.launchApp(serial, app); await sleep(7000);
    const root = (await backend.dumpUi(serial)).rect!, bad: number[] = [];
    for (let i = 0; i < 2; i++) {
      const a = await backend.screenshot(serial); await sleep(800); const b = await backend.screenshot(serial); // 찍는 시간까지 1초 남짓
      let refused = 0, n = 0;
      for (let gy = 1; gy < 8; gy++) for (let gx = 1; gx < 6; gx++) { const p = { x: root.x + (root.width * gx) / 6, y: root.y + (root.height * gy) / 8 }; n++; if (!sameAround(view(png(a), root.width, root.height), p, view(png(b), root.width, root.height), p)) refused++; }
      bad.push(Math.round((100 * refused) / n));
    }
    device.push({ app, '거부한 점 %(2번)': bad.join(', ') });
  }
  await backend.button(serial, 'home').catch(() => {}); await close(); console.table(device);
}
function png(s: unknown): Uint8Array { if (s instanceof Uint8Array) return s; const o = s as { data?: unknown; png?: unknown }; const d = o.data ?? o.png; return typeof d === 'string' ? Buffer.from(d, 'base64') : (d as Uint8Array); }
writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), synthetic, device }, null, 1) + '\n'); process.exit(0);
