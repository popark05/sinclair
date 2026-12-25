// 앱 노트: 앱마다 사람이 써서 테스트와 함께 관리하는 지식(메뉴 위치·용어·주의할 화면)을 act·탐색에 참고로 싣는다.
// 에이전트는 노트를 쓰지 않는다: 앱 화면의 글은 신뢰할 수 없어, 그대로 적히면 다음 실행의 지시가 된다. 판정에도 싣지 않는다(판정은 화면만 본다).
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

/** 앱(Android 패키지·iOS 번들 id·웹 origin, 모르면 undefined) → 노트 글. 없으면 undefined */
export type AppNotes = (app: string | undefined) => Promise<string | undefined>;

/** 테스트 폴더 안의 노트 폴더 이름 */
export const APP_NOTES_DIR = 'app-notes';
/** 싣는 글자 상한: 매 턴 가는 글이라 짧은 지도여야 한다 */
export const APP_NOTES_MAX = 4_000;

/** 앱 → 파일 이름(확장자 빼고). 웹은 호스트(포트가 있으면 _포트) */
function noteName(app: string): string | undefined {
  let name = app;
  if (/^https?:/i.test(app)) { try { const u = new URL(app); name = u.port ? `${u.hostname}_${u.port}` : u.hostname; } catch { return undefined; } }
  return /^[\w-][\w.-]*$/.test(name) ? name : undefined; // 경로 글자가 섞인 이름으로 폴더 밖을 읽지 않는다
}

export function createAppNotes(dir: string, options: { /** 화면에서 앱을 알 수 없을 때(iOS 트리에는 앱 id 가 없다) */ defaultApp?: string } = {}): AppNotes {
  return async (app) => {
    const id = app || options.defaultApp;
    const name = id ? noteName(id) : undefined;
    if (!name) return undefined;
    let text: string;
    try { text = (await fs.readFile(path.join(dir, `${name}.md`), 'utf8')).trim(); } catch { return undefined; }
    if (!text) return undefined;
    return text.length > APP_NOTES_MAX ? `${text.slice(0, APP_NOTES_MAX)}\n… (노트 ${text.length - APP_NOTES_MAX}자 생략)` : text;
  };
}
