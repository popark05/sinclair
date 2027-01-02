// usb-stuck.test.ts 가 따로 띄우는 디바이스 서버: 폰 둘 가운데 하나는 USB 호출이 돌아오지 않는다.
// 메인 스레드가 멈추는지 보려면 시험과 다른 프로세스여야 한다. 데몬처럼 SIGTERM 을 직접 받는다.
import { createAndroidBackend } from '../../src/android/android-backend.ts';
import { createDeviceServer } from '../../src/server.ts';
import { serveHttp } from '../../src/http.ts';
import { FakeAndroid } from '../adb/fake-android.ts';
import { FakeUsbBackend, FakeUsbDevice, StuckUsbDevice } from '../adb/fake-usb.ts';

const stuckAt = process.argv[2] as StuckUsbDevice['stuckAt'];
const backend = createAndroidBackend({
  dadb: { includeEmulators: false, keyPair: null },
  usbBackend: new FakeUsbBackend([new StuckUsbDevice(new FakeAndroid().services, 'STUCK', stuckAt), new FakeUsbDevice(new FakeAndroid().services, 'GOOD')]),
  helperApkPath: '/nonexistent/helper.apk', probeWaitMs: 300,
});
const http = await serveHttp(createDeviceServer([backend]));
process.on('SIGTERM', () => { void Promise.all([http.close(), backend.close()]).then(async () => { console.log('닫음'); const { endProcess } = await import('../../src/end-process.ts'); endProcess(0); }); });
console.log(JSON.stringify({ port: http.port, token: http.token }));
