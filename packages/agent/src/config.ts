// 환경변수 → agent.act 설정 한 벌(실행기 + 한도). runner-agent 가 runTests 의 agent 옵션으로 넘긴다.
// 실행기 설정은 claudeOptionsFromEnv, act 한도는 SINCLAIR_AGENT_ACT_MAX_TURNS·SINCLAIR_AGENT_ACT_TIMEOUT_MS. 잘못된 값은 ModelConfigError
import { claudeOptionsFromEnv, createClaudeExecutor, envInt } from './claude.ts';
import { ModelConfigError, type StepExecutor } from './executor.ts';
import type { AppNotes } from './app-notes.ts';
import { piiFromEnv, type PiiFilter } from './pii.ts';
import type { VisionOptions, VisionUse } from './vision.ts';

const VISION_USES: readonly VisionUse[] = ['explore', 'act', 'judge'];
const listOf = (raw: string | undefined): string[] => [...new Set((raw ?? '').split(',').map((x) => x.trim()).filter(Boolean))];

/** SINCLAIR_AGENT_VISION(켤 곳: explore,act,judge, 좌표 탭 tap_at 은 act·explore 에 더해서)·SINCLAIR_AGENT_VISION_APPS(허용 앱). 둘 다 없으면 undefined */
export function visionFromEnv(env: Record<string, string | undefined> = process.env): VisionOptions | undefined {
  const uses = listOf(env.SINCLAIR_AGENT_VISION), apps = listOf(env.SINCLAIR_AGENT_VISION_APPS);
  const tapAt = uses.includes('tap_at');
  const wrong = uses.find((u) => u !== 'tap_at' && !(VISION_USES as readonly string[]).includes(u));
  if (wrong !== undefined) throw new ModelConfigError(`SINCLAIR_AGENT_VISION=${JSON.stringify(env.SINCLAIR_AGENT_VISION)}: ${VISION_USES.join('·')}·tap_at 을 쉼표로`);
  if (tapAt && !uses.includes('act') && !uses.includes('explore')) throw new ModelConfigError('SINCLAIR_AGENT_VISION: tap_at 은 act 나 explore 와 함께 켠다');
  if (!uses.length && !apps.length) return undefined;
  return { apps, ...Object.fromEntries(uses.filter((u) => u !== 'tap_at').map((u) => [u, true])), ...(tapAt ? { tapAt } : {}) };
}

export interface AgentSetup { executor: StepExecutor; maxTurns?: number; timeoutMs?: number; safetyNet?: { pixels?: boolean }; incidents?: { permission?: 'allow' | 'deny' }; pii?: PiiFilter; /** 화면 그림(screen-vision 06) */ vision?: VisionOptions; /** 앱 노트(테스트 폴더의 app-notes/). 환경변수가 아니라 부르는 쪽이 폴더로 만든다 */ appNotes?: AppNotes }

export function agentFromEnv(env: Record<string, string | undefined> = process.env): AgentSetup {
  const executor = createClaudeExecutor(claudeOptionsFromEnv(env));
  const maxTurns = envInt(env, 'SINCLAIR_AGENT_ACT_MAX_TURNS', 1, 200);
  const timeoutMs = envInt(env, 'SINCLAIR_AGENT_ACT_TIMEOUT_MS', 1000, 3_600_000);
  const sp = env.SINCLAIR_AGENT_ACT_SAFETY_PIXELS;
  if (sp && sp !== '0' && sp !== '1') throw new ModelConfigError(`SINCLAIR_AGENT_ACT_SAFETY_PIXELS=${JSON.stringify(sp)}: 1 또는 0 이어야 함`);
  const perm = env.SINCLAIR_AGENT_ACT_PERMISSION;
  if (perm && perm !== 'allow' && perm !== 'deny') throw new ModelConfigError(`SINCLAIR_AGENT_ACT_PERMISSION=${JSON.stringify(perm)}: allow 또는 deny 여야 함`);
  const vision = visionFromEnv(env);
  return { executor, pii: piiFromEnv(env), ...(vision ? { vision } : {}), ...(perm ? { incidents: { permission: perm as 'allow' | 'deny' } } : {}), ...(sp === '1' ? { safetyNet: { pixels: true } } : {}), ...(maxTurns !== undefined ? { maxTurns } : {}), ...(timeoutMs !== undefined ? { timeoutMs } : {}) };
}
