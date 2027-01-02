import { stuckUsbCalls } from './adb/transport/usb-guard.ts';

/**
 * 할 일을 마친 CLI 를 끝낸다. 보통은 종료 코드만 두고 저절로 끝나게 하지만, 돌아오지 않는 USB 호출은 이벤트 루프를 계속 붙잡아
 * 정리를 다 마치고도 프로세스가 남는다(USB 를 쥔 채 남으면 다음 프로세스가 폰을 열지 못한다). 그때만 직접 끝낸다.
 */
export function endProcess(code: number): void {
  process.exitCode = code;
  const check = (): void => {
    const calls = stuckUsbCalls();
    if (calls.length === 0) return;
    console.error(`돌아오지 않는 USB 호출을 두고 끝냄: ${calls.join(' / ')}`);
    process.exit(code);
  };
  check();
  setInterval(check, 200).unref(); // 마칠 때 기한 안이던 호출이 그 뒤에 기한을 넘길 수 있다
}
