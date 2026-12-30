// 녹화 탭(recording-edit 04): control-plane 의 공유 녹화를 툴바 앱으로 거른 목록 → 열기 → 스텝 지우기·대상 기술자 고치기·입력 글자 고치기·끝 표지 빼기
// → 고친 사람·사유로 저장(편집 이력, 서버가 앞 모습을 남김) → 지우기·앞 모습으로 되돌리기 → 이 기기에서 재생(툴바 앱을 처음부터, 모델 없음).
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Text, Heading } from '@astryxdesign/core/Text';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import type { CacheEntry, CacheTarget } from '@sinclair/protocol';
import type { RecordingSummaryView, StudioApi } from '../../shared/studio-ipc.ts';
import { describeTarget, removeAction, removeAnchor, setTarget, setText } from '../../shared/recording-edit.ts';
import { ipcErrorMessage as message } from './labels.ts';
import { ProblemBanner, type Problem } from './problem.tsx';
import type { Activity } from './activity.tsx';

const styles: Record<string, CSSProperties> = {
  panel: { padding: 'var(--spacing-4)', height: '100%', minHeight: 0 },
  list: { overflow: 'auto', maxHeight: '30vh' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 'var(--font-size-sm, 13px)' },
  cell: { borderBottom: '1px solid var(--color-border, #ddd)', padding: '4px 6px', verticalAlign: 'top', textAlign: 'left' },
};
const BY_KEY = 'sinclair.recordings.by';
/** 녹화의 앱은 웹이면 origin(러너 녹화 키와 같은 규칙) — 툴바의 시작 URL 을 그 모양으로 */
const appFilterOf = (app: string): string => { try { const u = new URL(app); return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : app; } catch { return app; } };
const when = (iso: string): string => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }); };

export function RecordingsPanel({ api, active, deviceId, appId, onBusyChange, onActivity, onOpenSettings }: { onOpenSettings?: () => void; api: StudioApi; active: boolean; deviceId: string; appId: string; onBusyChange?: (busy: boolean) => void; /** 탭의 점과 아래 상태 줄(재생만) */ onActivity?: (a: Activity | undefined) => void }) {
  const rec = api.recordings!;
  const [q, setQ] = useState('');
  const [items, setItems] = useState<RecordingSummaryView[]>();
  const [open, setOpen] = useState<{ key: string; summary: RecordingSummaryView; original: CacheEntry; draft: CacheEntry; deleted?: true; hasPrevious: boolean }>();
  const [editing, setEditing] = useState<{ index: number; target: CacheTarget }>();
  const [by, setBy] = useState(() => { try { return localStorage.getItem(BY_KEY) ?? ''; } catch { return ''; } });
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState<Problem>();
  /** 목록을 못 받은 까닭. '녹화가 없다' 와 다르다: 서버에 연결하지 못했는데 없다고 말하던 것(C1) */
  const [loadError, setLoadError] = useState<unknown>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (query = q): Promise<void> => {
    // 성공해도 상태 문구는 그대로 둔다 — 저장·지우기 뒤 목록을 다시 읽을 때 그 결과 문구를 지우지 않게
    try { const list = await rec.list({ ...(appId ? { app: appFilterOf(appId) } : {}), ...(query.trim() ? { q: query.trim() } : {}) }); setItems(list); setLoadError(undefined); }
    catch (e) { setItems(undefined); setLoadError(e); }
  }, [rec, appId, q]);
  // 탭이 보일 때·툴바 앱이 바뀔 때 다시 읽는다(시작 때 한 번만 읽지 않는다 — 알려진 실수)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (active) void load(); }, [active, appId]);

  const openItem = async (s: RecordingSummaryView): Promise<void> => {
    try {
      const r = await rec.get(s.key);
      setOpen({ key: s.key, summary: s, original: r.entry, draft: r.entry, ...(r.deleted ? { deleted: true as const } : {}), hasPrevious: !!r.previous || s.deleted });
      setEditing(undefined); setReason(''); setStatus('');
    } catch (e) { setProblem({ title: '녹화를 열지 못했어요', error: e }); }
  };
  const change = (f: (e: CacheEntry) => CacheEntry): void => { if (!open) return; try { setOpen({ ...open, draft: f(open.draft) }); setStatus(''); } catch (e) { setProblem({ title: '이렇게는 고칠 수 없어요', error: e }); } };
  const dirty = !!open && JSON.stringify(open.draft) !== JSON.stringify(open.original);
  const run = async (label: string, failed: string, f: () => Promise<string>): Promise<void> => {
    setBusy(true); onBusyChange?.(true); setProblem(undefined); setStatus(`${label} 있어요`);
    try { setStatus(await f()); } catch (e) { setStatus(''); setProblem({ title: failed, error: e }); } finally { setBusy(false); onBusyChange?.(false); }
  };
  const save = (): Promise<void> => run('저장하고', '저장하지 못했어요', async () => {
    const saved = await rec.save(open!.key, open!.draft, by.trim(), reason.trim());
    try { localStorage.setItem(BY_KEY, by.trim()); } catch { /* 저장 못 해도 된다 */ }
    setOpen({ ...open!, original: saved, draft: saved, hasPrevious: true });
    setReason(''); void load();
    return '저장했어요. 다음 실행부터 고친 녹화로 재생해요. 앞 모습으로 되돌릴 수 있어요';
  });
  const replay = (): Promise<void> => run('재생하고', '재생하지 못했어요', async () => {
    onActivity?.({ state: 'running', text: '녹화를 재생하고 있어요' });
    const r = await rec.replay(deviceId, open!.key, appId ? { restartApp: appId } : undefined).catch((e: unknown) => { onActivity?.({ state: 'fail', text: `재생하지 못했어요 · ${message(e)}` }); throw e; });
    onActivity?.(r.outcome === 'replayed' ? { state: 'ok', text: '녹화대로 끝까지 재생했어요' } : { state: 'fail', text: `재생이 ${r.executed}/${r.total} 단계에서 멈췄어요` });
    return r.outcome === 'replayed' ? `${r.total}단계를 녹화대로 끝까지 재생했어요` : `${r.executed}/${r.total}단계에서 멈췄어요: ${r.reason ?? r.outcome}`;
  });
  const remove = (): Promise<void> => run('지우고', '지우지 못했어요', async () => {
    await rec.remove(open!.key);
    setOpen({ ...open!, deleted: true, hasPrevious: true }); void load();
    return '지웠어요. 다음 실행 때 다시 녹화해요. 앞 모습으로 되돌릴 수 있어요';
  });
  const restore = (): Promise<void> => run('되돌리고', '되돌리지 못했어요', async () => {
    const r = await rec.restore(open!.key);
    if (r === 'no-previous') return '되돌릴 앞 모습이 없어요';
    await openItem(open!.summary); void load();
    return '앞 모습으로 되돌렸어요';
  });

  return (
    <Stack as="section" aria-label="녹화" direction="vertical" gap={3} style={styles.panel}>
      <Stack direction="horizontal" gap={2}>
        <TextInput type="search" label="녹화 검색" isLabelHidden size="sm" placeholder="테스트 이름이나 목표로 찾기" value={q} onChange={setQ}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void load(q); } }} />
        <Button label="새로 고침" size="sm" variant="ghost" onClick={() => void load()} />
        <Text type="supporting" color="secondary" maxLines={1}>{appId ? `${appFilterOf(appId)} 앱의 녹화만 보여요` : '모든 앱의 녹화가 보여요. 위에 앱을 넣으면 그 앱만 보여요'}</Text>
      </Stack>
      {loadError !== undefined ? <ProblemBanner problem={{ title: '녹화 목록을 불러오지 못했어요', error: loadError }} onRetry={() => void load()} onOpenSettings={onOpenSettings} /> : items === undefined ? <Text type="supporting" color="secondary">불러오고 있어요</Text> : items.length === 0 ? (
        <EmptyState isCompact title={q.trim() || appId ? '조건에 맞는 녹화가 없어요' : '아직 녹화가 없어요'} description="세션을 녹화로 저장하거나, AI 문장으로 된 테스트가 통과하면 여기에 생겨요" />
      ) : (
        <StackItem style={styles.list}>
          <List aria-label="녹화 목록" density="compact">
            {items.map((s) => (
              <ListItem key={s.key} label={`${s.about?.testId ?? `이름 없는 녹화 ${s.key.slice(0, 8)}`} · ${s.about?.instruction ?? ''}`}
                description={`${s.actions}단계${s.gap ? ' · 앞부분만' : ''}${s.edits ? ` · ${s.edits}번 고침` : ''}${s.deleted ? ' · 지운 녹화' : ''} · ${when(s.updatedAt)}${s.recordedBy.agentId ? ` · ${s.recordedBy.agentId}` : ''}`}
                onClick={() => void openItem(s)} />
            ))}
          </List>
        </StackItem>
      )}
      {open ? (
        <Stack direction="vertical" gap={2}>
          <Heading level={3} maxLines={2}>{open.summary.about?.testId ?? open.key.slice(0, 12)} · {open.summary.about?.instruction ?? ''}</Heading>
          <Text type="supporting" color="secondary">시작 앱 {open.draft.start.app ?? '알 수 없음'} · 녹화 {when(open.draft.createdAt)}{open.draft.recordedBy.agentId ? ` · ${open.draft.recordedBy.agentId}` : ''}{open.draft.gap ? ` · ${open.draft.gap.reason === 'visual-target' ? '그림으로 찾아야 하는 단계' : '실행할 때마다 바뀌는 값'} 앞까지만 재생하고 나머지는 AI가 이어서 해요` : ''}{open.deleted ? ' · 지운 녹화의 앞 모습' : ''}</Text>
          <table aria-label="녹화 단계" style={styles.table}>
            <thead><tr><th style={styles.cell}>#</th><th style={styles.cell}>동작</th><th style={styles.cell}>대상</th><th style={styles.cell}>입력</th><th style={styles.cell} /></tr></thead>
            <tbody>{open.draft.actions.map((a, i) => (
              <tr key={i}>
                <td style={styles.cell}>{i + 1}</td>
                <td style={styles.cell}><code>{a.tool}{a.direction ? ` ${a.direction}` : ''}</code></td>
                <td style={styles.cell}>{a.target ? describeTarget(a.target) : '—'}</td>
                <td style={styles.cell}>{a.tool === 'type'
                  ? <TextInput label={`${i + 1}단계 입력 글자`} isLabelHidden size="sm" value={a.text ?? ''} onChange={(v) => change((e) => setText(e, i, v))} />
                  : a.text ?? ''}</td>
                <td style={styles.cell}>
                  <Stack direction="horizontal" gap={1}>
                    {a.target ? <Button label="대상 고치기" size="sm" variant="ghost" onClick={() => setEditing({ index: i, target: { ...a.target! } })} /> : null}
                    <Button label="단계 지우기" size="sm" variant="ghost" onClick={() => change((e) => removeAction(e, i))} />
                  </Stack>
                </td>
              </tr>
            ))}</tbody>
          </table>
          {editing ? (
            <Stack direction="horizontal" gap={2} aria-label="대상 고치기">
              {(['role', 'label', 'testId', 'placeholder'] as const).map((k) => (
                <TextInput key={k} label={k === 'role' ? '역할(role)' : k === 'label' ? '이름(label)' : k === 'testId' ? 'testId' : 'placeholder'} size="sm" value={editing.target[k] ?? ''} onChange={(v) => setEditing({ ...editing, target: { ...editing.target, [k]: v } })} />
              ))}
              <Button label="대상 적용" size="sm" variant="secondary" onClick={() => { change((e) => setTarget(e, editing.index, editing.target)); setEditing(undefined); }} />
              <Button label="취소" size="sm" variant="ghost" onClick={() => setEditing(undefined)} />
            </Stack>
          ) : null}
          {open.draft.end.anchors.length || open.draft.end.gone?.length ? (
            <List aria-label="끝 확인 표지" density="compact">
              {open.draft.end.anchors.map((t, i) => <ListItem key={`a${i}`} label={`보여야 함: ${describeTarget(t)}`} endContent={<Button label="표지 빼기" size="sm" variant="ghost" onClick={() => change((e) => removeAnchor(e, 'anchors', i))} />} />)}
              {(open.draft.end.gone ?? []).map((t, i) => <ListItem key={`g${i}`} label={`사라져야 함: ${describeTarget(t)}`} endContent={<Button label="표지 빼기" size="sm" variant="ghost" onClick={() => change((e) => removeAnchor(e, 'gone', i))} />} />)}
            </List>
          ) : null}
          {open.draft.edits?.length ? (
            <List aria-label="편집 이력" density="compact">
              {[...open.draft.edits].reverse().map((e, i) => <ListItem key={i} label={`${e.by} · ${e.reason}`} description={when(e.at)} />)}
            </List>
          ) : null}
          <Stack direction="horizontal" gap={2}>
            <TextInput label="고친 사람" size="sm" value={by} onChange={setBy} />
            <TextInput label="고친 사유" size="sm" value={reason} onChange={setReason} />
            <Button label="저장" size="sm" variant="primary" isDisabled={!dirty || !by.trim() || !reason.trim() || busy} onClick={() => void save()} />
            {dirty ? <Button label="고친 것 버리기" size="sm" variant="ghost" onClick={() => setOpen({ ...open, draft: open.original })} /> : null}
          </Stack>
          <Stack direction="horizontal" gap={2}>
            <Button label="이 기기에서 재생" size="sm" variant="secondary" isDisabled={!deviceId || busy || dirty || !!open.deleted} onClick={() => void replay()} />
            <Button label="앞 모습으로 되돌리기" size="sm" variant="ghost" isDisabled={busy || !open.hasPrevious} onClick={() => void restore()} />
            <Button label="녹화 지우기" size="sm" variant="ghost" isDisabled={busy || !!open.deleted} onClick={() => void remove()} />
          </Stack>
        </Stack>
      ) : null}
      {problem ? <ProblemBanner problem={problem} onOpenSettings={onOpenSettings} onDismiss={() => setProblem(undefined)} /> : null}
      <Stack as="output" aria-label="녹화 상태" role="status"><Text type="supporting" color="secondary">{status}</Text></Stack>
    </Stack>
  );
}
