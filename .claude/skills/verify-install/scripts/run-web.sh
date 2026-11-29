#!/usr/bin/env bash
# 설치본 에이전트로 웹 Run(spec 0004 티켓 06): 샘플 웹 상점(수정판)을 설치본 Node 로 띄우고, 정답 테스트 7개를 (1) run --engine web, (2) daemon --engine web(브라우저 슬롯 2개, 워커 프로세스)으로 → 둘 다 verified.
# 브라우저는 그 머신의 것(설치된 Chrome → SINCLAIR_WEB_BROWSER → Playwright Chromium). playwright-core 는 설치본 node_modules 에서 풀린다(번들 external).
# 사용: scripts/run-web.sh <RUN_DIR>   증거: evidence/install-web.json
set -uo pipefail
RUN_DIR=${1:?RUN_DIR 필요}
. "$(dirname "$0")/lib.sh"; RUN_DIR=$(resolve_run_dir "$RUN_DIR")
REPO=$(cd "$(dirname "$0")/../../../.." && pwd)
DIR=$(install_dir "$RUN_DIR"); PORT=$(server_port "$RUN_DIR")
URL="http://127.0.0.1:$PORT"; CYCLE="install-web-$(date +%s)"
mkdir -p "$RUN_DIR/web/site" "$RUN_DIR/web/tests" "$RUN_DIR/evidence"
# 샘플은 설치본 밖에서 온다(사용자의 웹 앱·테스트 폴더 자리): 페이지와 정답 테스트만 복사, 서버는 설치본 Node 로
cp "$REPO/samples/web-shop/site/index.html" "$RUN_DIR/web/site/"
cp "$REPO/samples/web-shop/tests/answer-key.sinclair.ts" "$RUN_DIR/web/tests/"
cat >"$RUN_DIR/web/serve.mjs" <<'JS'
import { createServer } from 'node:http'; import { readFileSync } from 'node:fs';
const page = readFileSync(new URL('./site/index.html', import.meta.url));
const s = createServer((q, r) => { if (/^\/(fixed|defects)\/$/.test(new URL(q.url, 'http://x').pathname)) { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(page); } else { r.writeHead(404); r.end(); } });
s.listen(0, '127.0.0.1', () => console.log(`READY http://127.0.0.1:${s.address().port}`));
JS
"$DIR/node/node" "$RUN_DIR/web/serve.mjs" >"$RUN_DIR/web/serve.out" 2>&1 &
SHOP_PID=$!
for _ in $(seq 1 50); do grep -q READY "$RUN_DIR/web/serve.out" && break; sleep 0.1; done
SHOP=$(sed -n 's/^READY //p' "$RUN_DIR/web/serve.out")
curl -s -X POST "$URL/cycles" -d "{\"cycleId\":\"$CYCLE\",\"build\":\"verify\",\"targets\":[{\"id\":\"chromium\",\"platform\":\"web\"}]}" >/dev/null
OUT=$(cd /tmp && "$DIR/bin/sinclair-agent" run --control-plane "$URL" --cycle "$CYCLE" --target chromium --tests "$RUN_DIR/web/tests" --engine web --app "$SHOP/fixed/" --cache off --spool "$RUN_DIR/spool" 2>&1); CODE=$?
VIEW=$(curl -s "$URL/cycles/$CYCLE")
# (2) 데몬: 조건 타깃 Run 을 브라우저 슬롯으로 받아 워커에서 돈다
DCYCLE="install-web-daemon-$(date +%s)"
curl -s -X POST "$URL/cycles" -d "{\"cycleId\":\"$DCYCLE\",\"build\":\"verify\",\"targets\":[{\"id\":\"chromium\",\"platform\":\"web\"}],\"suite\":{\"tests\":\"$RUN_DIR/web/tests\"}}" >/dev/null
curl -s -X POST "$URL/cycles/$DCYCLE/runs" -d '{"targetId":"chromium"}' >/dev/null
(cd /tmp && exec "$DIR/bin/sinclair-agent" daemon --control-plane "$URL" --engine web --app "$SHOP/fixed/" --tests "$RUN_DIR/web/tests" --cache off --agent verify-web --spool "$RUN_DIR/spool-daemon" --poll 500 >"$RUN_DIR/web/daemon.out" 2>&1) &
DAEMON_PID=$!
DSTATE=""
for _ in $(seq 1 60); do sleep 2; DSTATE=$(curl -s "$URL/cycles/$DCYCLE" | node -p 'const v=JSON.parse(require("fs").readFileSync(0));v.state+"/"+v.verdict'); case "$DSTATE" in finished*) break;; esac; done
SLOTS=$(curl -s "$URL/fleet" | node -p 'JSON.parse(require("fs").readFileSync(0)).nodes.find((n)=>n.agentId==="verify-web")?.devices.filter((d)=>d.platform==="web").length ?? 0')
kill -TERM "$DAEMON_PID" 2>/dev/null; wait "$DAEMON_PID" 2>/dev/null
kill "$SHOP_PID" 2>/dev/null; wait "$SHOP_PID" 2>/dev/null
DOUT=$(cat "$RUN_DIR/web/daemon.out")
node -e "$mask_js"'const [code,out,view,dest,home,dstate,slots,dout]=process.argv.slice(1);const v=JSON.parse(view);require("fs").writeFileSync(dest,JSON.stringify({exitCode:Number(code),output:mask(out,home).split("\n"),cycle:{state:v.state,verdict:v.verdict,tests:Object.keys(v.matrix).length,cells:Object.fromEntries(Object.entries(v.matrix).map(([t,c])=>[t,c.chromium?.verdict]))},daemon:{cycle:dstate,webSlots:Number(slots),output:mask(dout,home).split("\n").filter((l)=>/브라우저|결과|fleet|run |데몬/.test(l))}},null,2))' "$CODE" "$OUT" "$VIEW" "$RUN_DIR/evidence/install-web.json" "$HOME" "$DSTATE" "$SLOTS" "$DOUT"
echo "WEB exit=$CODE $(node -p "const v=JSON.parse(process.argv[1]);v.state+'/'+v.verdict+' tests='+Object.keys(v.matrix).length" "$VIEW") browser=$(echo "$OUT" | sed -n 's/^브라우저 \([^,]*\),.*/\1/p' | head -1)"
echo "WEB-DAEMON $DSTATE slots=$SLOTS"
[ "$CODE" = "0" ] && [ "$DSTATE" = "finished/verified" ] && [ "$SLOTS" = "2" ]
