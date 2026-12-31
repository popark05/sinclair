// node --experimental-transform-types --no-warnings crash-check.mjs <repo> <appId> <outDir> <settings.json>
import { pathToFileURL } from 'node:url'; import path from 'node:path';
const [repo, app, out, settings] = process.argv.slice(2);
const load = (p) => import(pathToFileURL(path.join(repo, p)).href);
const { createAndroidBackend, createDeviceServer } = await load('packages/device-layer/src/index.ts');
const { createMobileEngine, rpcOverDispatcher } = await load('packages/engine-mobile/src/index.ts');
const { graphExplore } = await load('apps/runner-agent/src/graph-explore.ts');
const { resolveHelperApk } = await load('apps/runner-agent/src/helper-apk.ts');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const createEngine = async (args, log) => {
  const apk = await resolveHelperApk({ env: process.env, cacheDir: args.helperCache, log });
  const backend = createAndroidBackend({ dadb: { includeEmulators: false, authTimeoutMs: 60000 }, probeWaitMs: 60000, helperApkPath: apk.path, onHelperStep: (_s, t) => log(`헬퍼: ${t}`) });
  let list = []; for (let i = 0; i < 20 && !(list = await backend.listDevices()).some((d) => d.state === 'device'); i++) await wait(500);
  const id = list.find((d) => d.state === 'device')?.id; if (!id) { await backend.close(); throw new Error('기기 없음'); }
  const engine = createMobileEngine(rpcOverDispatcher(createDeviceServer([backend])), { deviceId: id, appId: app });
  const timer = setTimeout(async () => { log('>> 여기서 앱을 일부러 죽임(am crash)'); await backend.shell(id, `am crash ${app}`).catch((e) => log(`am crash 실패: ${e.message}`)); }, 12000);
  return { engine, deviceId: id, app, dispose: async () => { clearTimeout(timer); await backend.terminateApp(id, app).catch(() => {}); await backend.button(id, 'home').catch(() => {}); await backend.close(); } };
};
process.exitCode = await graphExplore(['--app', app, '--steps', '20', '--pace', 'fast', '--reset', 'off', '--out', out, '--settings', settings], process.env, { createEngine });
