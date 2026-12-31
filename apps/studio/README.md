# Sinclair Studio

테스트를 작성·디버깅하는 데스크탑 앱입니다. 기기 화면을 보며 자연어 목표로 에이전트 세션을 돌리고, 판정을 더해 테스트 코드로 내보내거나 Cycle 로 실행합니다.

## 설치 (macOS)

1. `Sinclair-Studio-<버전>-mac-arm64.dmg`(Apple Silicon) 또는 `…-mac-x64.dmg`(Intel)를 열어 `Sinclair Studio` 를 `응용 프로그램` 으로 끌어 놓습니다.
2. 서명하지 않은 사내 배포본이라 처음 한 번 격리 속성을 지웁니다.
   ```bash
   xattr -dr com.apple.quarantine "/Applications/Sinclair Studio.app"
   ```
   그래도 막히면 시스템 설정 → 개인정보 보호 및 보안에서 허용합니다.
3. `/tmp` 같은 임시 폴더에 두면 Console 의 'Studio 에서 열기' 링크(`sinclair://`)가 이 앱으로 오지 않습니다. `응용 프로그램` 이나 홈 폴더 아래에 둡니다.

Node·Android 헬퍼 APK 를 함께 넣어 두었으므로 따로 설치할 것은 없습니다.

## CLI(control-plane·에이전트)

Studio 안에 CLI 가 들어 있어 따로 설치하지 않아도 됩니다. PATH 에 링크를 걸어 씁니다.

```bash
mkdir -p ~/.local/bin   # PATH 에 있는 폴더(예: /usr/local/bin)면 어디든
ln -sf "/Applications/Sinclair Studio.app/Contents/Resources/cli/bin/sinclair-agent" ~/.local/bin/
ln -sf "/Applications/Sinclair Studio.app/Contents/Resources/cli/bin/sinclair-control-plane" ~/.local/bin/
sinclair-control-plane --port 4780          # Console: http://127.0.0.1:4780/console/
sinclair-agent daemon --control-plane http://127.0.0.1:4780 --targets android --tests <테스트 폴더>
```

Studio 와 같은 Node·헬퍼 APK 를 쓰고, 버전도 Studio 와 같습니다. Studio 를 업데이트하면 CLI 도 함께 바뀝니다. 기기 노드 서버나 Windows 처럼 Studio 가 없는 머신은 CLI zip 설치본(`pnpm dist`)을 씁니다.

## 설정

- **Claude API 키·사내망 CA**: Finder 로 띄운 앱은 터미널 환경변수를 받지 못합니다. `~/.config/sinclair/env` 에 적어 두면 읽습니다(권한 600 권장). 받는 이름은 `ANTHROPIC_*`, `SINCLAIR_*`, `NODE_EXTRA_CA_CERTS` 뿐입니다.
  ```bash
  export ANTHROPIC_API_KEY=…
  export NODE_EXTRA_CA_CERTS=$HOME/.certs/all-system-certs.pem   # 사내망
  ```
- **control-plane·테스트 폴더**: 오른쪽 위 톱니바퀴(`설정`). 기본 control-plane 은 `http://127.0.0.1:4780`.

## 기기

- **데몬이 떠 있으면**(`sinclair-agent daemon`, 위 CLI) Studio 는 데몬이 가진 기기에 붙습니다(`새로 고침` 의 도움말에 `실행기로 연결됨`). 데몬이 그 기기로 Run 을 돌리는 동안은 화면을 10초마다만 받고 세션을 막습니다.
- **데몬이 없으면** Studio 가 USB 기기를 직접 엽니다. Android 는 USB 디버깅 허용, 데몬·adb 서버와 동시에 같은 기기를 잡지 않습니다.
- **iPhone**: Xcode, Apple ID 로그인, iPhone 개발자 모드가 필요하고, `packages/device-layer/ios-runner/build.sh` 로 러너를 빌드해 `SINCLAIR_IOS_XCTESTRUN`(env 파일)에 경로를 줍니다. 무료 팀 서명은 7일마다 다시 빌드합니다.

## 화면 흐름 탭

탐색한 앱의 화면 흐름이 가운데 있고, 탐색·세션·화면·오류는 오른쪽 한 칸에서 바뀝니다. 기기는 왼쪽에 있고 접을 수 있습니다.

- **탐색**: 위에서 고른 기기의 앱(웹은 시작 URL)을 돌며 서로 다른 화면을 찾습니다. 화면 흐름이 그 자리에서 자랍니다. 보이는 버튼은 무엇이든 누르므로 테스트용 계정으로 돌리고, 로그아웃·삭제·결제처럼 누르면 안 되는 것은 `탐색 설정`(버튼 옆 화살표)의 `누르지 않을 버튼` 에 적습니다. 이름이 똑같은 버튼만 건너뜁니다.
- 같은 앱의 화면 흐름이 있으면 **이어서 탐색**이 기본입니다. 안 눌러 본 버튼부터 하고 거기에 더합니다. `처음부터 새로 탐색` 은 `탐색 설정` 안에 있습니다(앞의 것은 그대로 남습니다). 화면 하나를 고르고 `여기부터 탐색` 을 누르면 거기까지 간 뒤 그 화면의 남은 버튼만 눌러 봅니다. 가는 동안은 `고른 화면으로 가고 있어요` 로 보이고 누른 횟수에 들지 않습니다. 도착하지 못하면 다른 화면을 탐색하지 않고 멈추고, 어디서 막혔는지 말합니다. 폰에 이미 그 화면이 떠 있으면 앱을 다시 켜지 않습니다(웹은 늘 처음부터 갑니다). 새로 나온 화면은 더하지만 거기서 이어 가지는 않습니다.
- **세션**: `새 세션` 으로 바로 시작하거나, 화면을 고르고 `여기서 세션 시작` 으로 그 화면까지 간 뒤 시작합니다. 끝나면 지나간 화면과 누른 버튼을 같은 앱의 화면 흐름에 이어 붙이고, 결과 아래의 `이 순서만 보기` 로 세션이 간 순서만 봅니다. 넣은 글자는 남기지 않습니다.
- **온 길**: 화면을 고르면 시작 화면부터 거기까지 온 길이 굵은 선으로 이어지고 나머지는 흐려집니다. 오른쪽 칸의 위에도 같은 길이 있어, 누르면 앞 화면으로 갑니다. 앱 밖에 나갔다 돌아온 화면은, 시작 쪽에서 눌러 간 기록이 있으면 그 길로, 없으면 나가기 전 화면에 점선(`앱 밖`)으로 잇습니다. 둘 다 없으면 길이 기록에 없다고 적습니다.
- **순서만 보기**: 화면을 고르고 `여기까지 순서만 보기` 를 누르면 시작 화면에서 거기까지만 한 줄로 보입니다.
- **오른쪽 버튼 메뉴**: 화면, 앱이 꺼진 곳, 빈 곳을 오른쪽 버튼으로 누르면 거기서 할 수 있는 일이 나옵니다(키보드는 화면을 고르고 Shift+F10). 지금 할 수 없는 것은 흐리고 까닭이 붙습니다.
- **화면의 이름**: 기록된 제목이 `본문 바로가기` 같은 링크, 그림 파일 이름, 진행률이거나 이 화면의 제목이 아니면(상표, 다른 탭, 버튼·입력칸의 글, 읽을 글) 화면에 적힌 머리글을, 없으면 눌러서 온 버튼의 이름을 보입니다. 이름이 겹치면 어디서 왔는지를 붙입니다. 보이는 이름만 바뀌고 기록은 그대로입니다.
- **버튼 수**: 카드의 숫자는 그 화면에만 있는 안 눌러 본 버튼의 수입니다. 메뉴·뒤로·새로고침처럼 여러 화면에 똑같이 있고 어디선가 눌러 본 버튼은 빼고, 오른쪽 칸의 `다른 화면에도 있는 버튼` 에 모읍니다. 가장 많이 남은 다섯 곳만 노란색입니다.
- **약한 곳**: 화면이 24개를 넘으면 오른쪽에 약한 곳의 목록이 나오고, 오류가 났거나 테스트가 실패했거나 없거나 그 화면의 안 눌러 본 버튼이 4개 이상인 화면이 목록에 나옵니다. 오른쪽 목록에서 거르고, 고르면 거기까지의 순서만 보입니다. 테스트는 그 화면 흐름으로 만든 것(이름의 `@graph-…`)이 테스트 폴더에 있을 때만 따집니다.
- **오류**: 탐색하다 앱이 죽거나 멈췄거나 오류 화면이나 빈 화면이 떴거나 로그에만 오류가 남았으면 그 화면에 표시가 붙습니다. 누르면 어느 화면의 어느 버튼이었는지와 그 순간의 로그를 봅니다. `?` 는 짐작한 것입니다(문구, 빈 화면, 로그). 로그는 토큰과 개인정보를 가려 이 컴퓨터의 탐색 폴더(`logs/`)에만 둡니다.
- **멀리서와 가까이서**: 화면이 많아 다 넣으면 그림을 알아볼 수 없을 때는 이름만 적힌 작은 네모로 보이고, 확대하면 그 자리에서 실제 화면 그림이 든 카드로 펼쳐집니다.
- 점선은 앞 화면 다음에 나왔지만 누른 버튼이 기록에 없는 화면입니다(화면이 저절로 바뀌었거나 글자를 넣어 넘어감). 선이 없으면 온 길이 기록되지 않은 화면입니다(앱을 켰을 때나 앱 밖에서 돌아왔을 때 나온 화면, 이 기능 전에 탐색한 것). 화면을 고르면 어떻게 나왔는지 보입니다.
- 왼쪽 위에서 다른 앱의 화면 흐름을 고릅니다. `sinclair-agent graph-explore` 로 만든 폴더는 거기의 `폴더 열기` 로 엽니다.
- 결과는 `~/Library/Application Support/Sinclair Studio/graphs/` 에 쌓입니다. 화면 그림이 그대로 들어 있어 개인정보가 보일 수 있습니다.

## 업데이트

Studio 는 설정의 control-plane 에 새 버전이 있는지 기동 때와 4시간마다 확인합니다. 새 버전이 있으면 툴바에 `업데이트 x.y.z` 버튼이 나옵니다. 누르면 받아서 확인한 뒤 같은 자리의 앱을 바꾸고 다시 띄웁니다. 설정 대화상자에서 지금 버전을 보고 바로 확인할 수도 있습니다. `응용 프로그램` 처럼 쓸 수 있는 폴더에 둔 앱만 업데이트됩니다(디스크 이미지 안에서 띄운 앱은 업데이트하지 않습니다).

**배포(운영자):** `pnpm dist:studio` 가 만든 `release/studio/` 의 `Sinclair-Studio-<v>-mac-*.zip` 과 `latest-mac.json` 을 한 폴더에 두고, control-plane 을 `--studio-releases-dir <그 폴더>`(또는 `SINCLAIR_CP_STUDIO_RELEASES_DIR`)로 띄웁니다. 새 버전은 파일만 바꿔 끼우면 되고, 재시작은 필요 없습니다. 버전은 루트 `package.json` 의 version 입니다.

## Console 에서 열기

Console 케이스 상세의 'Studio 에서 열기' 는 control-plane 에 열기 요청을 남기고 `sinclair://open?request=<id>` 를 엽니다. Studio 가 떠 있으면 바로 앞으로 와서 기기·목표를 채우고, 꺼져 있으면 링크가 Studio 를 띄웁니다. 실행은 사람이 누릅니다.

## 개발

```bash
pnpm --filter @sinclair/studio dev     # electron-vite dev --watch
pnpm dist:studio                       # release/studio/ 에 dmg·zip(--dir 은 .app 만)
```

검증: `.claude/skills/verify-studio`(개발 모드 fake·실기 `--device [--platform ios|android]`, 설치본 `scripts/verify-install.ts`).
