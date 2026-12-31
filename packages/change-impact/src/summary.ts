// 견줄 커밋을 고르는 데 필요한 저장소의 모습: 지금 커밋, 최근 커밋들, 그래프를 만든 때까지의 마지막 커밋.
import { ImpactError, Repo, type RepoCommit } from './repo.ts';

export interface RepoSummary {
  head: RepoCommit;
  branch?: string;
  /** 최근 것부터. 지금 커밋도 들어 있다 */
  commits: RepoCommit[];
  /** since 까지의 마지막 커밋. 그보다 오래된 커밋이 없으면 없다 */
  before?: RepoCommit;
  /** 커밋하지 않은 변경이 있다(분석에는 들어가지 않는다) */
  dirty: boolean;
}

export function repoSummary(root: string, o: { since?: Date; max?: number } = {}): RepoSummary {
  const repo = new Repo(root);
  repo.commit('HEAD'); // git 저장소가 아니면 여기서 까닭을 말한다
  const commits = repo.recent(o.max ?? 50), head = commits[0];
  if (!head) throw new ImpactError(`커밋이 없는 저장소: ${root}`);
  const branch = repo.branch(), before = o.since && !Number.isNaN(o.since.getTime()) ? repo.lastBefore(o.since) : undefined;
  return { head, ...(branch ? { branch } : {}), commits, ...(before ? { before } : {}), dirty: repo.dirty() };
}
