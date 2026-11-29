#!/usr/bin/env bash
# sinclair-ios-screen 빌드(ios-live 01): macOS 전용. Info.plist(카메라 사용 설명)를 실행 파일에 넣어야 macOS 가 권한을 물을 수 있다.
#   ./build.sh                               → build/sinclair-ios-screen (이 Mac 의 아키텍처)
#   ./build.sh --arch arm64|x64 --out <dir>  → <dir>/sinclair-ios-screen (Studio 설치본, scripts/dist-studio.mjs)
# ad-hoc 서명한다 — 서명이 전혀 없는 실행 파일은 TCC 가 다루지 못한다.
set -euo pipefail
cd "$(dirname "$0")"
ARCH=""; OUT="build"
while [ $# -gt 0 ]; do
  case "$1" in
    --arch) ARCH="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    *) echo "알 수 없는 인자: $1" >&2; exit 2 ;;
  esac
done
TARGET=()
case "$ARCH" in
  "") ;;
  arm64) TARGET=(-target arm64-apple-macos14) ;;
  x64) TARGET=(-target x86_64-apple-macos14) ;;
  *) echo "알 수 없는 아키텍처: $ARCH" >&2; exit 2 ;;
esac
mkdir -p "$OUT"
swiftc -O ${TARGET[@]+"${TARGET[@]}"} -o "$OUT/sinclair-ios-screen" main.swift -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker Info.plist
codesign --force --sign - "$OUT/sinclair-ios-screen"
echo "$(cd "$OUT" && pwd)/sinclair-ios-screen"
