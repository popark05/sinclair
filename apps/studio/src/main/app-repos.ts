// 앱마다 고른 git 저장소의 폴더(변경 영향 탭): userData/app-repos.json. 사람이 대화상자에서 고른 폴더만 들어간다. 렌더러는 앱의 이름만 말하고 경로는 정하지 못한다.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

export function createAppRepos(file: string) {
  const read = async (): Promise<Map<string, string>> => {
    try {
      const v: unknown = JSON.parse(await readFile(file, 'utf8'));
      return new Map(typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string' && path.isAbsolute(e[1])) : []);
    } catch { return new Map(); } // 없거나 깨짐: 다시 고르면 된다
  };
  return {
    get: async (app: string): Promise<string | undefined> => (await read()).get(app),
    async set(app: string, dir: string): Promise<void> {
      const all = (await read()).set(app, dir);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify(Object.fromEntries(all), null, 2), { mode: 0o600 });
    },
  };
}
