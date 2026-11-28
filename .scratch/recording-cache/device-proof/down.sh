#!/usr/bin/env bash
RUN_DIR=${1:?}
kill -TERM "$(cat $RUN_DIR/daemon.pid 2>/dev/null)" 2>/dev/null; sleep 3
kill -TERM "$(cat $RUN_DIR/cp.pid 2>/dev/null)" 2>/dev/null; sleep 1
adb start-server >/dev/null 2>&1; echo DOWN
