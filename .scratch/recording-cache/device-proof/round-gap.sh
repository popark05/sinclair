#!/usr/bin/env bash
# 한 라운드: Cycle 등록 → android Run → finished 까지 기다린다(상한 8분). 사용: round.sh <RUN_DIR> <이름>
set -uo pipefail
RUN_DIR=${1:?}; NAME=${2:?}; PORT=$(cat "$RUN_DIR/port"); URL="http://127.0.0.1:$PORT"
CYCLE="proof-$NAME-$(date +%s)"
curl -s -X POST "$URL/cycles" -H 'content-type: application/json' --data "{\"cycleId\":\"$CYCLE\",\"build\":\"proof\",\"targets\":[{\"id\":\"android\",\"platform\":\"android\"}],\"suite\":{\"tests\":\".scratch/recording-cache/device-proof/tests-gap\"}}" >/dev/null
curl -s -X POST "$URL/cycles/$CYCLE/runs" -H 'content-type: application/json' --data '{"targetId":"android"}' >/dev/null
STATE=""
for _ in $(seq 1 1920); do
  STATE=$(curl -s "$URL/cycles/$CYCLE" | node -p 'try{JSON.parse(require("fs").readFileSync(0,"utf8")).state}catch{""}' 2>/dev/null)
  [ "$STATE" = "finished" ] && break
  sleep 0.25
done
curl -s "$URL/cycles/$CYCLE" >"$RUN_DIR/cycle-$NAME.json"
echo "$CYCLE" >"$RUN_DIR/cycle-$NAME.id"
echo "ROUND $NAME cycle=$CYCLE state=$STATE verdict=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).verdict' "$RUN_DIR/cycle-$NAME.json")"
