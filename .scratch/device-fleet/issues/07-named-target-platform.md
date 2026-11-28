# 07: 이름 타깃이 다른 플랫폼 기기로 임대된다

**Status:** done

실기기(2026-11-28): Android 와 iPhone 이 함께 꽂힌 노드에서 이름 타깃(`android`) Run 이 iPhone 으로 임대되어 테스트가 "설치되지 않은 앱: com.android.settings / com.google.android.youtube" 로 막혔다. `sinclair-agent run` 도 `--device` 없이 "첫 기기" 를 골라 같은 실패(run-once 실기기 증거 02 가 blocked 로 덮였던 원인).

원인: control-plane 은 이름 타깃에 플랫폼 조건이 없어 노드가 내놓은 기기 중 아무것이나 주고, run-once 는 목록의 첫 기기를 고른다. 이름은 라벨일 뿐(가짜 노드가 Android 기기로 `ios` 이름 타깃을 맡는 기존 테스트)이라 이름에서 플랫폼을 추론하지 않는다.

## 고친 것(실패 테스트 먼저)

- [x] 노드가 앱 설정으로 플랫폼을 정한다(`namedPlatform`): `--app` 만 → Android, `--ios-app` 만 → iOS, 둘 다·둘 다 없음 → 지금처럼.
- [x] 데몬 클레임에 `namedDevices`(이름 타깃에 쓸 기기) — control-plane 은 이름 타깃에 그 기기만 임대(조건 타깃은 조건으로만, 없으면 옛 동작, devices 의 부분집합이 아니면 400). 구버전 서버에는 내놓는 기기 자체를 줄여 청한다. 시작 로그로 알린다.
- [x] run-once `chooseDevice`: `--device`, 없으면 그 플랫폼의 첫 기기, 없으면 첫 기기.
- [x] 실기기: Android + iPhone 이 꽂힌 채 `run`(시리얼 없음) → SM-N981N, 데몬(이름 타깃 android, `--app` 만) → …XLZW 임대 verified.

## 남은 것

- 노드가 `--app`·`--ios-app` 을 둘 다 주면 이름 타깃은 여전히 아무 기기로 간다(그 노드는 두 플랫폼 앱을 다 안다는 뜻). 플랫폼을 고정하려면 조건 타깃(`{id, platform}`)을 쓴다.
