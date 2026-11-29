#!/usr/bin/env node
// 가짜 sinclair-ios-screen(테스트): 인자가 FAIL 이면 오류 코드 3 과 사유, 아니면 설정 + JPEG 프레임을 20ms 마다. 표준 입력이 닫히면 끝난다
const [udid] = process.argv.slice(2);
// ASK 면 권한 창을 기다리는 척(표지 한 줄 뒤 1초 조용) 하고 시작한다
if (udid === 'FAIL') { process.stderr.write('화면 캡처 장치에 FAIL 가 없음\n'); process.exit(3); }
const frame = (kind, body) => { const h = Buffer.alloc(6); h[0] = kind; h.writeUInt32BE(body.length, 2); process.stdout.write(Buffer.concat([h, body])); };
let t;
const start = () => {
  frame(1, Buffer.from(JSON.stringify({ codec: 'jpeg', width: 640, height: 1386, deviceWidth: 1242, deviceHeight: 2688 })));
  t = setInterval(() => frame(3, Buffer.from([0xff, 0xd8, 0xff, 0xd9])), 20);
};
// SLOW 면 표지 아닌 한 줄 뒤 1초 조용
if (udid === 'ASK') { process.stderr.write('카메라 권한을 묻는 중 — Electron.app 의 권한 창에서 허용\n'); setTimeout(start, 1000); } else if (udid === 'SLOW') { process.stderr.write('장치 찾는 중\n'); setTimeout(start, 1000); } else start();
process.stdin.on('end', () => { clearInterval(t); process.exit(0); });
process.stdin.resume();
