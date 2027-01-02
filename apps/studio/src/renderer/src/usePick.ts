// (시험용 자리) 지금 동작: 번호만 같으면 그대로 고른 것으로 본다
import type { StudioSnapshot } from '../../shared/studio-ipc.ts';
export const stillThere = (_before: StudioSnapshot, ref: string, _after: StudioSnapshot): string | undefined => ref;
