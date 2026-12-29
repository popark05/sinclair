#!/usr/bin/env bash
# 턴 시간 측정: 임시 control-plane 하나에 Run 하나(녹화 끔, 트레이스 켬)를 돌리고 요약한다.
# BENCH_TESTS 로 테스트 폴더를 바꿀 수 있다. 화면 파일은 RUN_DIR 에만 남는다(개인정보가 보일 수 있음). 사용(리포 루트에서): run.sh <ios|android> <기기 id> <RUN_DIR> <요약.json>
set -uo pipefail
P=${1:?}; DEVICE=${2:?}; RUN_DIR=${3:?}; OUT=${4:?}; HERE=.scratch/screen-vision/bench
TESTS=${BENCH_TESTS:-$HERE/tests-$P}
mkdir -p "$RUN_DIR"
set -a; . "$HOME/.config/sinclair/env"; set +a   # 키는 출력하지 않는다
[ -f "$HOME/.certs/all-system-certs.pem" ] && export NODE_EXTRA_CA_CERTS="$HOME/.certs/all-system-certs.pem"
node apps/control-plane/bin/sinclair-control-plane.mjs --port 0 --store memory --artifacts-dir "$RUN_DIR/artifacts" >"$RUN_DIR/cp.out" 2>&1 &
CP=$!; trap 'kill -TERM $CP 2>/dev/null' EXIT
for _ in $(seq 1 60); do grep -q '^READY' "$RUN_DIR/cp.out" && break; sleep 0.25; done
PORT=$(sed -n 's/^READY http:\/\/[^:]*:\([0-9]*\).*/\1/p' "$RUN_DIR/cp.out" | head -1); URL="http://127.0.0.1:$PORT"
[ -n "$PORT" ] || { cat "$RUN_DIR/cp.out"; exit 1; }
curl -s -X POST "$URL/cycles" -H 'content-type: application/json' --data "{\"cycleId\":\"timing\",\"build\":\"timing\",\"targets\":[{\"id\":\"t\",\"platform\":\"$P\"}],\"suite\":{\"tests\":\"$TESTS\"}}" >/dev/null
node apps/runner-agent/bin/sinclair-agent.mjs run --control-plane "$URL" --cycle timing --target t --tests "$TESTS" --device "$DEVICE" --cache off --trace on --spool "$RUN_DIR/spool" >"$RUN_DIR/agent.out" 2>&1
echo "agent exit=$?"
curl -s "$URL/cycles/timing/usage" >"$RUN_DIR/usage.json"
node "$HERE/summary.mjs" "$RUN_DIR/artifacts" "$RUN_DIR/usage.json" >"$OUT" && cat "$OUT"
