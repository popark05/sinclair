// 문제 알림 하나: 무슨 일(제목), 왜(풀어 쓴 까닭), 무엇을 누르면 되는지(버튼). 원래 문구는 '자세히' 에 남긴다(문의할 때 쓴다).
import { Stack } from '@astryxdesign/core/Layout';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Text } from '@astryxdesign/core/Text';
import { ipcErrorMessage } from './labels.ts';

/** 원래 문구 → [까닭과 할 일, 설정에서 고칠 수 있는가]. 앞에서부터 처음 맞는 것 */
const KNOWN: ReadonlyArray<readonly [RegExp, (m: RegExpExecArray) => string, 'settings'?]> = [
  [/control-plane 에 닿지 않음\(([^)]*)\)/, (m) => `테스트 서버(${m[1]})가 응답하지 않아요. 서버가 켜져 있는지, 주소가 맞는지 확인해 주세요`, 'settings'],
  [/controlPlane: http/, () => '테스트 서버 주소는 http:// 나 https:// 로 시작해야 해요'],
  [/testsDir:/, () => '테스트 폴더는 / 나 ~/ 로 시작하는 전체 경로여야 해요'],
  [/설정\(control-plane|control-plane 주소/, () => '테스트 서버 주소가 정해져 있지 않아요. 설정에서 넣어 주세요', 'settings'],
  [/자격 증명을 거부함/, () => 'AI 연결 키가 맞지 않아요', 'settings'],
  [/자격 증명이 없음|자격 증명을 얻지 못함|API_KEY 없음/, () => 'AI 연결 키가 없어요', 'settings'],
  [/Claude API 에 닿지 않음/, () => 'AI 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요. 회사 안이면 보안 인증서 설정이 필요할 수 있어요', 'settings'],
  [/도는 중|이미 실행 중|이미 탐색 중/, () => '이 기기에서 다른 일이 실행되고 있어요. 끝나거나 중지한 뒤에 다시 눌러 주세요'],
  [/작업 프로세스/, () => '스튜디오 안의 작업 프로그램이 멈췄어요. 스튜디오를 다시 켜 주세요'],
  [/데몬이 꺼져 있음/, () => '실행기가 꺼져 있어요. 실행기를 다시 켜면 저절로 이어져요'],
  [/Xcode 가 iPhone 에 연결하지 못함.*?(?:\((\d+)초 뒤에 다시 띄움|$)/s, (m) => `맥의 Xcode가 iPhone에 연결하지 못했어요. iPhone의 잠금을 풀고 케이블을 다시 꽂아 주세요. 그래도 같으면 iPhone을 껐다 켜 주세요${m[1] ? `. 그냥 두면 ${m[1]}초 뒤에 다시 해 봐요` : ''}`],
  [/기기 연결이 없음|안에 응답 없음/, () => '기기와 연결이 끊겼어요. 케이블과 화면 잠금을 확인하고 새로 고침을 눌러 주세요'],
  [/턴 한도 (\d+) 안에/, (m) => `${m[1]}단계 안에 목표를 이루지 못했어요. 목표를 더 작게 나누거나 자세히 적어 주세요`],
  [/시간 한도 (\d+)ms/, (m) => `정해진 시간(${Math.round(Number(m[1]) / 1000)}초) 안에 끝내지 못했어요`],
  [/토큰 예산/, () => '정해 둔 AI 사용량을 다 써서 멈췄어요'],
  [/Incident: 같은 호출|네 번 반복/, () => '같은 동작을 되풀이해도 화면이 나아가지 않아 멈췄어요. 목표를 더 자세히 적어 주세요'],
  [/모델 호출 실패/, () => 'AI를 부르지 못했어요. 잠시 뒤에 다시 실행해 주세요'],
  [/git 저장소가 아님|앱 저장소 폴더가 없음|커밋이 없는 저장소/, () => '고른 폴더에서 앱의 git 저장소를 찾지 못했어요. 앱 코드를 받아 둔 폴더를 다시 골라 주세요'],
  [/Swift 도 아닌 저장소|웹 코드는 아직/, () => 'Android와 iPhone 앱의 코드만 볼 수 있어요. 웹 코드는 아직 안 돼요'],
  [/저장소에 없는 커밋: (.+)/, (m) => `앱 저장소에 ‘${m[1]}’ 커밋이 없어요. 이름을 확인하거나 저장소를 최신으로 받아 주세요`],
  [/git 을 찾을 수 없음/, () => '이 컴퓨터에서 git을 찾지 못했어요. git을 설치해 주세요'],
  [/고른 화면으로 만들 수 있는 테스트가 없음/, () => '고른 화면은 기록된 길이 없어 테스트를 만들 수 없어요. 화면 흐름에서 이어서 탐색해 주세요'],
  [/이미 있음/, () => '같은 이름의 파일이 이미 있어요. 다른 이름을 써 주세요'],
];

export function explain(error: unknown): { why: string; raw?: string; fix?: 'settings' } {
  const raw = ipcErrorMessage(error);
  for (const [re, say, fix] of KNOWN) { const m = re.exec(raw); if (m) return { why: say(m), raw, ...(fix ? { fix } : {}) }; }
  return { why: raw };
}

/** 화면이 들고 있는 문제: 무슨 일인지와, 있으면 받은 오류 */
export interface Problem { title: string; error?: unknown }

export function ProblemBanner({ problem, onRetry, onOpenSettings, onDismiss, status = 'error' }: { problem: Problem; onRetry?: (() => void) | undefined; /** 설정에서 고칠 수 있는 문제일 때만 버튼이 보인다 */ onOpenSettings?: (() => void) | undefined; onDismiss?: (() => void) | undefined; status?: 'error' | 'warning' }) {
  const e = problem.error === undefined ? undefined : explain(problem.error);
  const toSettings = e?.fix === 'settings' ? onOpenSettings : undefined;
  return (
    <Banner role="alert" status={status} title={problem.title}
      description={e ? <Stack direction="vertical" gap={1}><Text wordBreak="break-word">{e.why}</Text>{e.raw ? <Collapsible defaultIsOpen={false} trigger={<Text type="supporting" color="secondary">자세히</Text>}><Text type="supporting" color="secondary" wordBreak="break-word">{e.raw}</Text></Collapsible> : null}</Stack> : undefined}
      endContent={onRetry || toSettings ? <Stack direction="horizontal" gap={1}>
        {toSettings ? <Button label="설정 열기" size="sm" variant="secondary" onClick={toSettings} /> : null}
        {onRetry ? <Button label="다시 시도" size="sm" variant="secondary" onClick={onRetry} /> : null}
      </Stack> : undefined}
      {...(onDismiss ? { isDismissable: true, onDismiss, dismissLabel: '닫기' } : {})} />
  );
}
