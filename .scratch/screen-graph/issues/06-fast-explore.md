# 06: 더 빠른 탐색

**What to build:** 조작과 그 뒤의 화면을 한 번에 받는 길(헬퍼 `/act`·`/capture`, `device.io.act`, `Engine.act`)과, 그것을 쓰는 `graph-explore --pace fast`(뒤로 가서 길 잇기, 의심 가는 이동 다시 해 보기).

**Acceptance:** 같은 기기·앱·조작 수에서 `--pace steady` 보다 번당 시간이 70% 이하이고, 찾은 화면이 적지 않고, 그 그래프로 만든 화면별 테스트가 `steady` 의 것보다 덜 통과하지 않는다.

**Blocked by:** 02

**Status:** 완료(2026-12-30). 실기에서 번당 2.21초 → 1.22초, 만든 테스트의 통과율은 `steady` 보다 낮지 않다. 남은 것은 Comments

스펙: specs/0011-settled-act.md

## 실기 확인 (Android)

기기에 **Sinclair Helper 0.3.0** 이 깔린다(이미 있으면 갈아 끼운다. 접근성 서비스는 에이전트가 다시 켠다). 이 브랜치가 아닌 리포로 돌아가서 돌리면 그쪽 버전이 다시 깔린다. 다른 것은 깔지도, 설정을 바꾸지도 않는다.

```bash
git fetch origin fast-explore
git worktree add ../sinclair-fast origin/fast-explore && cd ../sinclair-fast
pnpm install --frozen-lockfile
pnpm check

(cd packages/device-layer/android-helper && \
  JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ANDROID_HOME=$HOME/Library/Android/sdk ./gradlew assembleDebug)

adb shell pm list packages | grep nowinandroid        # 앱 id 확인. 공개 앱이면 다른 것도 된다
adb kill-server                                       # 에이전트가 USB 를 직접 쓴다
APP=<앱 id>; OUT=$HOME/sinclair-fast-results
for PACE in steady fast steady fast; do
  node apps/runner-agent/bin/sinclair-agent.mjs graph-explore --app $APP --steps 60 --pace $PACE --out $OUT/$PACE-$(date +%H%M%S) | tee -a $OUT.log
done
grep "걸린 시간" $OUT.log
```

볼 것

1. 마지막 줄의 `조작 한 번에 N초`: `fast` 가 `steady` 의 70% 이하인가. 계산값은 `fast` 0.9~1.2초, `steady` 1.5~1.9초.
2. `한 번에 조작하고 보기` 가 0번이 아닌가. 0번이거나 `예전 방식` 이면 새 헬퍼가 안 깔린 것이다.
3. `화면 N개`: `fast` 가 `steady` 보다 적지 않은가.
4. 잘못 적힌 이동: 네 결과로 `graph-tests` → `run`. `fast` 의 통과율이 `steady` 보다 낮지 않은가.
5. `누르기 전에 화면이 바뀜` 이 조작 수의 10%를 넘으면 화면이 저절로 바뀌는 앱이거나 150ms 가 짧은 것이다(`QUIET_MS`).
6. 그림(`screens/`)이 그 화면의 것인가. 전환 중간이 찍혔으면 250ms(`STEADY_QUIET_MS`)를 늘린다.

실제 차·결제·계정이 연결된 앱으로는 먼저 돌리지 않는다.

## Comments

- 2026-12-30: 폴더블 실기(Now in Android, 60번씩 두 번) 결과는 specs/0011. 남은 것: 화면별 테스트 실패 11개의 원인, 다른 앱·다른 기기.
- 2026-12-31: 위를 실기에서 봤다(번당 1.48·1.50초). 새로 보인 지도 오류 둘을 고쳤다(specs/0011 "그 실기 지도에서 틀린 곳"). (그 뒤 실기에서 봤다: 둘 다 없어졌고 번당 1.45·1.44초. 남은 것은 specs/0011.) 다시 볼 것: 제목이 `Saved/Now in Android` 처럼 섞인 화면이 없는가(첫 화면에서 `Done` 을 누른 지도여야 확인된다), 탭을 누른 이동이 떠난 화면으로 가지 않는가, 번당 1.5초쯤인가.
- 2026-12-31: 느려진 것을 줄였다(specs/0011 "느려진 만큼 되찾기"). 실기에서 볼 것: 번당 시간(1.35초쯤으로 어림), `앱 띄우기` 1번, 더 기다린 시간, `만들지 못함` 0, 제목이 섞인 화면이 없는가.
- 2026-12-30: 위의 볼 것을 실기에서 봤다(결과와 까닭은 specs/0011 "실기에서 다시 잰 것"). 남은 길 없는 화면, 탭 때문에 다른 화면에 도착하는 테스트, 앱을 자주 다시 띄우는 것을 고쳤다. (그 뒤 실기에서 봤다: 길은 모두 있고 번당 1.62초. 남은 것은 속도와 주제 화면 묶기, specs/0011.) 다시 볼 것: `만들지 못함` 0, `앱 띄우기` 가 1~2번인가, 번당 시간, 제목이 같은 화면(`Saved`·첫 화면·주제)이 둘로 나뉘지 않는가, 실패 가운데 화면 안의 '뒤로' 버튼을 찾지 못한 것이 없어졌는가. 통과율은 앱 상태(팔로우·북마크·테마)를 탐색 전과 같게 했을 때만 견준다.
- 2026-12-30: 길이 빠진 화면 둘. 하나는 다시 해 보기가 맞는 이동을 지운 것(로그에 남아 있었다: 주제 이름의 버튼이 그 주제 화면을 연 이동), 다른 하나는 주제를 고른 뒤 다시 띄운 첫 화면을 새 화면으로 적은 것으로 보인다(그 그래프 파일을 직접 보지는 못했다). 되살리며 까닭 둘을 더 찾아 넷을 고쳤다(specs/0011). 실기에서 볼 것: 같은 명령으로 `fast` 를 두 번 돌려 `graph-tests` 의 `만들지 못함` 이 0인가, 번당 1.22초에서 얼마나 느는가, 제목이 같은 화면(특히 떠난 화면의 버튼이 섞인 것)이 줄었는가, 실패 가운데 다른 화면의 '뒤로' 버튼을 찾던 것이 없어졌는가.
- 2026-12-30: 구현. 이 리포의 코드를 가상 시계의 흉내 기기에서 돌려 번당 1.47~1.86초 → 0.90~1.19초. 다시 해 보기가 없으면 업무 앱을 끝까지 돌 때 잘못 적힌 이동이 2.4%, 있으면 0.8%.
- 2026-12-30: 기기 없는 곳에서 만들어 확인하지 못한 것: Gradle 로 APK 빌드, Compose 이벤트 간격(100ms 로 보았다), 헬퍼가 실제로 답하는 시간.
