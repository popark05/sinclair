// 벤치 공용: 시리얼 모양으로 Android/iPhone 백엔드를 열고 준비될 때까지 기다린다.
import { createAndroidBackend, createIosBackend, iosLauncherFromEnv, devicectlApps, type DeviceBackend } from '../../../packages/device-layer/src/index.ts';
import * as path from 'node:path';
export async function openDevice(serial: string): Promise<{ backend: DeviceBackend; close(): Promise<void> }> {
  const step = (_: string, s: string) => { if (!s.startsWith('xcodebuild')) console.error('준비:', s.split('/').at(-1)); };
  if (!/^[0-9A-F]{8}-[0-9A-F]{16}$/i.test(serial)) {
    const b = createAndroidBackend({ dadb: { includeEmulators: false }, onHelperStep: step });
    await b.listDevices();
    for (let i = 0; i < 80 && (await b.info(serial)).helper?.state !== 'ready'; i++) await new Promise((r) => setTimeout(r, 250));
    return { backend: b, close: () => b.close() };
  }
  return openIphone(serial, step);
}
async function openIphone(serial: string, step: (id: string, s: string) => void): Promise<{ backend: DeviceBackend; close(): Promise<void> }> {
  const xctestrun = process.env['SINCLAIR_IOS_XCTESTRUN'];
  const { launcher } = iosLauncherFromEnv({ ...process.env, ...(xctestrun ? { SINCLAIR_IOS_XCTESTRUN: path.resolve(xctestrun) } : {}) });
  const apps = devicectlApps();
  const b = createIosBackend({ launcher, appInstalled: apps.installed, installedApps: apps.list, onStep: step });
  await b.listDevices(); await b.dumpUi(serial);
  return { backend: b, close: () => b.close() };
}
