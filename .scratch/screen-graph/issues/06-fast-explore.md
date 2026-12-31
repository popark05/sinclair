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

## 다시 볼 것: 주제마다 다른 화면 (2026-12-31, 브랜치 named-screens)

모델을 부르지 않는다. 헬퍼는 0.3.0 그대로라 새로 깔 것이 없다. 앱 데이터를 지우지 않고, 폰의 애니메이션 설정도 바꾸지 않는다. 폰에서 12분쯤.

준비: 브랜치를 받아 `pnpm install --frozen-lockfile`, `pnpm check`. Studio 를 끄고, 떠 있는 동영상 창을 닫고, `adb kill-server`. Interests 의 팔로우를 앱의 버튼으로 모두 끄고 테마를 Default 로(지난번 잴 때와 같은 처음 상태).

1. **폰 없이: 전의 그래프로.** 지난번 `fast` 그래프 둘로 `graph-tests`. 통과: `만들지 못함` 0.
2. **두 번 탐색.** 두 번째 앞에도 준비를 다시 한다.
   ```bash
   A="node apps/runner-agent/bin/sinclair-agent.mjs"; APP=<앱 id>; OUT=$HOME/sinclair-named-screens
   for N in 1 2; do ${=A} graph-explore --app $APP --steps 60 --pace fast --reset off --out $OUT/$N-fast | tee -a $OUT.log; ${=A} graph-tests --graph $OUT/$N-fast --out $OUT/tests/$N-fast | tee -a $OUT.log; done
   node -e 'for (const f of process.argv.slice(1)) { const g = JSON.parse(require("fs").readFileSync(f + "/graph.json", "utf8")); console.log(f); for (const s of g.screens) console.log(" ", s.id, s.titles.join(" / "), "| 탭", JSON.stringify((s.selections || [])[0])); }' $OUT/1-fast $OUT/2-fast
   ```
   `${=A}` 는 맥의 zsh 에서 값을 낱말로 나눈다(bash 면 `$A`).

   | 볼 것 | 고치기 전(지도 1·2) | 통과 |
   | --- | --- | --- |
   | 조작 한 번에 | 1.45초·1.44초 | 둘 다 1.50초 이하 |
   | 앱 띄우기 | 1번·1번 | 2번 이하 |
   | `만들지 못함` | 0·0 | 0·0 |
   | 주제가 둘 이상 적힌 화면 | 2개·1개 | 0·0. 민 뒤의 `For you` 나 기사 글자가 함께 적힌 것은 괜찮다 |
   | 탭이 Interests 인 `Interests` | 2개·1개 | 1개·1개 |
   | `Now in Android` 와 `Saved` 가 한 화면 | 없음 | 없음(`Done` 을 누른 지도여야 확인된다) |
   | 화면 수 | 14·13 | 13개 이상 |
3. **만든 테스트를 한 번씩 `run`.** 통과: 실패가 모두 앱 상태(팔로우·북마크·테마) 탓이고, 다른 주제나 다른 화면에 도착한 것이 0. 주제 화면의 테스트는 제목도 확인한다.
4. **손으로: 뒤로 버튼.** For you 에서 기사의 주제 버튼으로 주제 화면을 열고 → Saved 탭 → For you 탭(주제 화면이 다시 열린다) → 화면 안 왼쪽 위 뒤로 버튼. 세 번 한다. 첫 화면으로 가는지, 그대로인지와, 그대로일 때 폰의 뒤로(밀기)는 되는지 적는다. 그대로면 앱의 동작이고 지도가 맞다. 매번 첫 화면으로 가면 탐색이 너무 일찍 눌렀을 수 있다.

5. **설정 창(79fe7ae 뒤에 고친 것).** 지도마다 제목이 `Settings` 인 화면은 둘 이하(테마 Default 와 Android). 만든 테스트의 `Settings` 단계가 `Android` 를 누르면 `Yes`·`No` 를 확인하지 않아야 한다.

1~4 는 79fe7ae 로 쟀다(2026-12-31, 결과는 specs/0011). 못 지킨 것은 `만들지 못함` 1·0 과 잘못 적힌 이동 1. 그 둘을 고친 커밋으로 다시 볼 때는 1, 2, 3, 5 만 한다. 4 는 확인이 끝났다.

03408ee 로 1, 2, 3, 5 를 쟀다(2026-12-31, 결과는 specs/0011). 못 지킨 것은 지도 2 의 번당 1.60초와 지도 탓 실패 1.

6. **다시 띄운 첫 화면(03408ee 뒤에 고친 것).** 위의 2, 3 을 다시 하며 본다. 끝줄의 `도중에 앱을 다시 띄우는 데` 를 번당 시간과 함께 적는다. 로그에 `앱을 다시 띄움` 이 있으면 `지금 sN` 이 그때 폰에 보이던 첫 화면(주제 고르기인지 기사 목록인지)과 같아야 한다. 없으면 이 항목은 확인하지 못한 것이다.

나빠진 것이 있으면 합치지 않는다: 그래프, 로그, 그 화면의 그림을 남긴다.

## Comments

- 2026-12-31: 03408ee 를 실기에서 봤다(번당 1.41·1.60초, 길 없는 화면 0·0). 두 번째 지도에서 앱을 다시 띄운 뒤의 첫 화면을 잘못 적은 것과, 다시 띄우지 않아도 됐던 것을 고쳤다(specs/0011 "도중에 앱을 다시 띄운 지도").
- 2026-12-31: 위를 실기에서 봤다(번당 1.48·1.37초, 묶인 주제 0·0). 새로 보인 길 없는 화면 하나와 잘못 적힌 이동 하나를 고쳤다(specs/0011 "보던 화면을 새 화면으로 적은 것"). `Android` 를 눌렀는데 `System default` 가 골라진 까닭은 모른다: 또 나오면 그때의 트리(자리 포함)를 남긴다.
- 2026-12-31: 서로 다른 주제가 한 화면으로 묶이는 것과 Interests 가 둘로 나뉘는 것을 고쳤다(specs/0011 "주제마다 다른 화면"). 흉내 앱에서만 봤다. 실기에서 볼 순서는 위.

- 2026-12-30: 폴더블 실기(Now in Android, 60번씩 두 번) 결과는 specs/0011. 남은 것: 화면별 테스트 실패 11개의 원인, 다른 앱·다른 기기.
- 2026-12-31: 위를 실기에서 봤다(번당 1.48·1.50초). 새로 보인 지도 오류 둘을 고쳤다(specs/0011 "그 실기 지도에서 틀린 곳"). (그 뒤 실기에서 봤다: 둘 다 없어졌고 번당 1.45·1.44초. 남은 것은 specs/0011.) 다시 볼 것: 제목이 `Saved/Now in Android` 처럼 섞인 화면이 없는가(첫 화면에서 `Done` 을 누른 지도여야 확인된다), 탭을 누른 이동이 떠난 화면으로 가지 않는가, 번당 1.5초쯤인가.
- 2026-12-31: 느려진 것을 줄였다(specs/0011 "느려진 만큼 되찾기"). 실기에서 볼 것: 번당 시간(1.35초쯤으로 어림), `앱 띄우기` 1번, 더 기다린 시간, `만들지 못함` 0, 제목이 섞인 화면이 없는가.
- 2026-12-30: 위의 볼 것을 실기에서 봤다(결과와 까닭은 specs/0011 "실기에서 다시 잰 것"). 남은 길 없는 화면, 탭 때문에 다른 화면에 도착하는 테스트, 앱을 자주 다시 띄우는 것을 고쳤다. (그 뒤 실기에서 봤다: 길은 모두 있고 번당 1.62초. 남은 것은 속도와 주제 화면 묶기, specs/0011.) 다시 볼 것: `만들지 못함` 0, `앱 띄우기` 가 1~2번인가, 번당 시간, 제목이 같은 화면(`Saved`·첫 화면·주제)이 둘로 나뉘지 않는가, 실패 가운데 화면 안의 '뒤로' 버튼을 찾지 못한 것이 없어졌는가. 통과율은 앱 상태(팔로우·북마크·테마)를 탐색 전과 같게 했을 때만 견준다.
- 2026-12-30: 길이 빠진 화면 둘. 하나는 다시 해 보기가 맞는 이동을 지운 것(로그에 남아 있었다: 주제 이름의 버튼이 그 주제 화면을 연 이동), 다른 하나는 주제를 고른 뒤 다시 띄운 첫 화면을 새 화면으로 적은 것으로 보인다(그 그래프 파일을 직접 보지는 못했다). 되살리며 까닭 둘을 더 찾아 넷을 고쳤다(specs/0011). 실기에서 볼 것: 같은 명령으로 `fast` 를 두 번 돌려 `graph-tests` 의 `만들지 못함` 이 0인가, 번당 1.22초에서 얼마나 느는가, 제목이 같은 화면(특히 떠난 화면의 버튼이 섞인 것)이 줄었는가, 실패 가운데 다른 화면의 '뒤로' 버튼을 찾던 것이 없어졌는가.
- 2026-12-30: 구현. 이 리포의 코드를 가상 시계의 흉내 기기에서 돌려 번당 1.47~1.86초 → 0.90~1.19초. 다시 해 보기가 없으면 업무 앱을 끝까지 돌 때 잘못 적힌 이동이 2.4%, 있으면 0.8%.
- 2026-12-30: 기기 없는 곳에서 만들어 확인하지 못한 것: Gradle 로 APK 빌드, Compose 이벤트 간격(100ms 로 보았다), 헬퍼가 실제로 답하는 시간.
