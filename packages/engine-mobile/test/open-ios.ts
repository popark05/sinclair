// 실기기 테스트들이 여는 iOS 기기 하나. 기본은 꽂힌 iPhone, SINCLAIR_TEST_SIMULATOR 가 있으면 켜져 있는 시뮬레이터(iPhone·Android USB 는 열지 않는다).
import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import { createDeviceServer, createIosBackend, devicectlCrashes, iosLauncherFromEnv, iosSimulatorsFromEnv, resolveSimulatorXctestrun } from '@sinclair/device-layer';
import { systemAlertOf, type Engine } from '@sinclair/protocol';
import { createMobileEngine, rpcOverDispatcher } from '../src/index.ts';

/** 1 이면 켜져 있는 것 하나, 아니면 그 UDID */
const simulator = process.env.SINCLAIR_TEST_SIMULATOR;
export const onSimulator = simulator !== undefined && simulator !== '';
/** 러너의 호스트 앱(알림·권한·크래시 버튼이 있다). 시뮬레이터 빌드는 접두를 바꾸지 않아 늘 같다 */
export const runnerApp = process.env.SINCLAIR_IOS_RUNNER_APP || (onSimulator ? 'dev.sinclair.runner' : undefined);

/** 떠 있는 시스템 알림창에 첫 버튼(허용 안 함)으로 답한다. 답하지 않은 창은 앱을 지웠다 깔아도 남아 다음 테스트를 가린다(시뮬레이터 iOS 26.3) */
export async function answerAlerts(engine: Engine): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const deny = systemAlertOf((await engine.observe()).root)?.children?.find((n) => n.role === 'button');
    if (!deny) return;
    await engine.perform(deny.ref, 'tap');
  }
  throw new Error('시스템 알림창이 닫히지 않음');
}

export async function openIos(): Promise<{ backend: ReturnType<typeof createIosBackend>; deviceId: string }> {
  if (!onSimulator) {
    const backend = createIosBackend({ launcher: iosLauncherFromEnv(process.env).launcher, crashes: devicectlCrashes() });
    return { backend, deviceId: (await backend.listDevices())[0]!.id };
  }
  const backend = createIosBackend({ usbmux: false, simulators: iosSimulatorsFromEnv(process.env, { log: console.log, ...(simulator !== '1' ? { only: simulator! } : {}) }) });
  const devices = await backend.listDevices();
  if (devices.length !== 1) throw new Error(devices.length ? `켜진 시뮬레이터가 ${devices.length}대: 1 대신 UDID 를 준다` : '켜져 있는 시뮬레이터가 없음');
  const deviceId = devices[0]!.id;
  const build = resolveSimulatorXctestrun(process.env);
  if (!build) throw new Error(devices[0]!.helper?.detail ?? '시뮬레이터용 러너 빌드가 없음');
  // 앞서 멈춘 테스트가 남긴 창에 먼저 답한다: 답하지 않고 앱을 지우면 창이 남는다. 확인용 시뮬레이터에서만 답한다: 실제 iPhone 의 창은 사람의 것이다
  try { await answerAlerts(createMobileEngine(rpcOverDispatcher(createDeviceServer([backend])), { deviceId, appId: runnerApp! })); } catch (err) { await backend.close(); throw err; }
  // 새로 깐 앱에서 시작한다: iOS 는 권한을 앱마다 한 번만 묻는다
  const simctl = (...args: string[]): unknown => execFileSync('xcrun', ['simctl', ...args], { stdio: 'ignore' });
  try { simctl('uninstall', deviceId, runnerApp!); } catch { /* 깔린 적이 없음 */ }
  simctl('install', deviceId, path.join(path.dirname(build), 'Debug-iphonesimulator/SinclairRunner.app'));
  return { backend, deviceId };
}
