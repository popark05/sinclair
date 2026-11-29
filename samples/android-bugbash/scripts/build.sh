#!/bin/sh
# 결함판·수정판 APK 를 dist/ 에 만든다: dist/shop-defects.apk, dist/shop-fixed.apk (같은 applicationId — 수정판을 덮어 설치하면 "고친 빌드").
# 처음 한 번은 네트워크가 필요할 수 있다(AGP·aapt2). 헬퍼 APK 를 빌드한 머신이면 --offline 으로 된다.
set -eu
cd "$(dirname "$0")/.."
export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
mkdir -p dist
./gradlew --offline -q assembleDebug -Pfixed=false
cp app/build/outputs/apk/debug/app-debug.apk dist/shop-defects.apk
./gradlew --offline -q assembleDebug -Pfixed=true
cp app/build/outputs/apk/debug/app-debug.apk dist/shop-fixed.apk
ls -l dist/*.apk
