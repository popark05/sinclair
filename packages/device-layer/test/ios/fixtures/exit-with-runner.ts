// 테스트용 자식 프로세스: 가짜 xcodebuild 러너를 띄운 뒤 stop() 없이 곧바로 process.exit 한다(데몬이 정리 없이 끝나는 경로).
import { existsSync } from 'node:fs';
import { xcodebuildLauncher } from '../../../src/ios/xcodebuild-launcher.ts';

const [bin, pidFile, mode] = process.argv.slice(2) as [string, string, string | undefined];
await xcodebuildLauncher({ xctestrun: '/x.xctestrun', xcodebuild: bin }).start('U1', 'tok', { onExit: () => {} });
// 가짜 러너가 실제로 떠서 pid 를 쓴 뒤에 끝난다(그 전에 끝나면 셸이 시작도 못 하고 죽어 정리를 확인할 수 없다)
// 상한은 테스트의 readPid 와 같게(약 10초): 전체 스위트 부하에서는 셸 기동이 3초를 넘었다
for (let i = 0; i < 330 && !existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 30));
if (mode === 'uncaught') setTimeout(() => { throw new Error('예상치 못한 오류'); }, 50); // 잡히지 않은 예외로 끝나는 경로
else process.exit(0);
