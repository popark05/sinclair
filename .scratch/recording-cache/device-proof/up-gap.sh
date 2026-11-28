#!/usr/bin/env bash
# 실기기 증명 인프라: control-plane(SQLite)과 데몬(mobile, 실제 모델)을 띄운다. 상태는 $RUN_DIR. 사용: up.sh <RUN_DIR>
set -uo pipefail
RUN_DIR=${1:?RUN_DIR 필요}; mkdir -p "$RUN_DIR"
adb kill-server >/dev/null 2>&1
node apps/control-plane/bin/sinclair-control-plane.mjs --port 0 --store sqlite --db "$RUN_DIR/cp.db" >"$RUN_DIR/cp.out" 2>&1 &
echo $! >"$RUN_DIR/cp.pid"
for _ in $(seq 1 60); do grep -q '^READY' "$RUN_DIR/cp.out" 2>/dev/null && break; sleep 0.25; done
PORT=$(sed -n 's/^READY http:\/\/[^:]*:\([0-9]*\).*/\1/p' "$RUN_DIR/cp.out" | head -1)
[ -n "$PORT" ] || { echo "control-plane 기동 실패"; cat "$RUN_DIR/cp.out"; exit 1; }
echo "$PORT" >"$RUN_DIR/port"
set -a; . "$HOME/.config/sinclair/env"; set +a   # 키는 출력하지 않는다
node apps/runner-agent/bin/sinclair-agent.mjs daemon --control-plane "http://127.0.0.1:$PORT" --targets android --tests .scratch/recording-cache/device-proof/tests-gap \
  --engine mobile --app com.google.android.youtube --agent proof-gap --spool "$RUN_DIR/spool" --poll 500 >"$RUN_DIR/daemon.out" 2>&1 &
echo $! >"$RUN_DIR/daemon.pid"
echo "UP port=$PORT cp=$(cat $RUN_DIR/cp.pid) daemon=$(cat $RUN_DIR/daemon.pid)"
