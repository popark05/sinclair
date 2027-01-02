// Device 패널(studio 03): 기기 화면(스냅샷)을 그리고 조작을 기기로 보낸다. 클릭 = 탭, 드래그 = 스와이프, 화면에 초점을 두고 치면 글자 입력·키.
// 웹 기기(studio-web 02)는 위에 주소 칸, 홈 대신 '처음 페이지'(드래그는 작업 프로세스에서 스크롤).
// 라이브 화면은 미디어라 astryx 컴포넌트가 아닌 <img>(object-fit: contain)를 쓴다 — 좌표 변환은 device-coords.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Icon } from '@astryxdesign/core/Icon';
import { ChevronDoubleLeftIcon, DevicePhoneMobileIcon } from '@heroicons/react/24/outline';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { DevicePlatform } from '@sinclair/protocol';
import { WEB_DEVICE_ID, type StudioApi, type StudioKey, type StudioSnapshot } from '../../shared/studio-ipc.ts';
import { fitRect, toDevicePoint, type Point } from './device-coords.ts';
import { HIGHLIGHT_BOX } from './highlight.ts';
import { findNode, nodeAt } from './inspector-model.ts';
import { explain, ProblemBanner } from './problem.tsx';
import { useCommands } from './useCommands.ts';
import { liveDeps, startLivePlayer, type LivePlayerOptions } from './live-player.ts';
import { keepLive } from './live-session.ts';

/** 이만큼 덜 움직였으면 탭(손 떨림), 넘으면 스와이프 */
const TAP_SLOP_PX = 10;
/** 글자는 모아서 한 번에 입력(키마다 RPC 를 부르지 않게) */
const TEXT_FLUSH_MS = 300;
/** 주소 칸의 글자 → 이동할 주소: 스킴이 없으면 https:// 를 붙인다(브라우저 주소창처럼) */
export const addressOf = (text: string): string => { const t = text.trim(); return /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`; };
/** Tab 은 넣지 않는다: 키보드만 쓰는 사람이 기기 화면에서 빠져나오지 못했다. 기기로 보내는 Tab 은 Ctrl+Tab(앱 메뉴 '실행') */
const KEY_MAP: Record<string, StudioKey> = { Enter: 'enter', Backspace: 'backspace', Escape: 'escape', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

const styles: Record<string, CSSProperties> = {
  panel: { padding: 'var(--spacing-3) var(--spacing-4)', height: '100%' },
  // 너비도 채운다: 가로 화면(웹 1280×800)은 너비가 한계라, 줄어든 틀이면 그림이 패널의 일부로만 그려졌다(세로 폰은 높이가 한계라 안 보였다)
  frame: { position: 'relative', flex: 1, minHeight: 0, width: '100%', alignSelf: 'stretch' },
  screen: { width: '100%', height: '100%', objectFit: 'contain', touchAction: 'none', cursor: 'pointer', outlineOffset: 2, display: 'block' },
  keep: { flexShrink: 0 },
  highlight: HIGHLIGHT_BOX,
};

export type DeviceUse = 'session' | 'tests' | 'recordings' | 'explore';
/** [누가 쓰는가, 그동안 사진 화면은 언제 바뀌는가(실시간 화면이면 말하지 않는다)] */
const USE_TEXT: Record<DeviceUse, [string, string]> = {
  session: ['세션이 이 기기를 쓰고 있어요', '화면은 한 단계가 끝날 때마다 바뀌어요'],
  tests: ['테스트가 이 기기를 쓰고 있어요', '화면은 테스트가 멈추거나 끝나면 바뀌어요'],
  recordings: ['녹화를 재생하고 있어요', '화면은 재생이 끝나면 바뀌어요'],
  explore: ['탐색이 이 기기를 쓰고 있어요', '화면 흐름에서 파란 테두리를 두른 것이 지금 화면이에요'],
};

export interface DevicePanelProps {
  api: StudioApi;
  deviceId: string;
  deviceLabel?: string;
  /** Android 만 끊긴 실시간 화면을 스스로 다시 잇는다: iPhone 은 켜고 끌 때 USB 가 다시 붙어 러너가 죽는다(CLAUDE.md) */
  platform?: DevicePlatform | undefined;
  snapshot?: StudioSnapshot;
  /** 조작을 보낸 뒤(화면을 곧바로 다시 받게) */
  onInput?: () => void;
  /** 스냅샷을 받지 못한 이유 */
  error?: string;
  /** Inspector 가 고른 노드(화면 위 하이라이트) */
  selectedRef?: string;
  /** 화면을 클릭하면 그 자리의 가장 안쪽 노드를 고른다(탭과 함께). 없으면 탭만 한다 */
  onSelectNode?: (ref: string) => void;
  /** 지금 화면을 떠나려고 눌렀다(뒤로, 홈, 주소). 고른 것을 새 트리가 오기 전에 놓는다: 실시간 그림은 트리보다 1초쯤 먼저 바뀐다 */
  onLeave?: () => void;
  /** 이 기기를 쓰고 있는 일. 그동안 사진 화면은 그 일에 맞춰서만 바뀐다 */
  usedBy?: DeviceUse | undefined;
  /** 데몬의 Run 이 이 기기를 쓰는 중 */
  inUse?: boolean;
  /** 실시간 화면이 켜지고 꺼질 때(live-stream 04 — 그동안 트리 폴링을 늦춘다) */
  onLiveChange?: (on: boolean) => void;
  /** 패널을 접는다. 없으면 접는 버튼이 없다 */
  onCollapse?: () => void;
  /** 재생기(테스트에서 바꿔 끼운다). 기본 WebCodecs 재생기 */
  livePlayer?: (o: LivePlayerOptions) => { stop(): void; done: Promise<void> };
}

export function DevicePanel({ api, deviceId, deviceLabel, platform, snapshot, onInput, error, selectedRef, onSelectNode, onLeave, usedBy, inUse, onLiveChange, onCollapse, livePlayer }: DevicePanelProps) {
  const img = useRef<HTMLImageElement>(null);
  // 실시간 화면(live-stream 04): 설정이 오면 canvas 로 그린다. 좌표·하이라이트는 설정의 기기 크기로(영상이 줄어 있어도). 끊기면 스냅샷으로
  const canvas = useRef<HTMLCanvasElement>(null);
  const [live, setLive] = useState<{ w: number; h: number }>();
  const [liveNote, setLiveNote] = useState<{ why: string; retrying: boolean }>();
  const liveOn = useRef(false);
  const liveChange = useRef(onLiveChange);
  liveChange.current = onLiveChange;
  useEffect(() => {
    if (!api.liveUrl || !deviceId) return;
    const set = (on: boolean): void => { if (liveOn.current !== on) { liveOn.current = on; liveChange.current?.(on); } };
    const draw = (frame: unknown): void => {
      const f = frame as { displayWidth?: number; displayHeight?: number; width?: number; height?: number; close?: () => void };
      const el = canvas.current;
      const ctx = el?.getContext('2d');
      if (el && ctx) {
        const w = f.displayWidth ?? f.width ?? 0, h = f.displayHeight ?? f.height ?? 0;
        if (w && h && (el.width !== w || el.height !== h)) { el.width = w; el.height = h; }
        ctx.drawImage(frame as CanvasImageSource, 0, 0);
        el.dataset.frames = String((Number(el.dataset.frames) || 0) + 1); // 그린 프레임 수(검증·진단)
      }
      f.close?.();
    };
    const session = keepLive({
      open: () => api.liveUrl!(deviceId),
      play: (url, on) => (livePlayer ?? startLivePlayer)({ url, ...liveDeps(), draw, ...on }),
      reconnect: platform === 'android',
      onLive: (c) => { setLive({ w: c.deviceWidth, h: c.deviceHeight }); setLiveNote(undefined); set(true); },
      onLost: (why, retrying) => { setLive(undefined); setLiveNote({ why, retrying }); set(false); },
    });
    return () => { session.stop(); setLive(undefined); setLiveNote(undefined); set(false); };
  }, [api, deviceId, platform, livePlayer]);
  /** 지금 그리는 화면 요소와 그 원본(기기 픽셀) 크기 */
  const screenOf = (): { el: HTMLElement; w: number; h: number } | undefined => {
    if (live && canvas.current) return { el: canvas.current, w: live.w, h: live.h };
    const el = img.current;
    return el && el.naturalWidth ? { el, w: el.naturalWidth, h: el.naturalHeight } : undefined;
  };
  const down = useRef<{ p: Point; at: number }>(undefined);
  const buffer = useRef('');
  const flushTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [problem, setProblem] = useState('');
  const [highlight, setHighlight] = useState<{ left: number; top: number; width: number; height: number }>();
  // 웹 기기(studio-web): 주소 칸. 고치는 중이 아니면 지금 페이지 URL 을 따라간다
  const isWeb = deviceId === WEB_DEVICE_ID;
  const [address, setAddress] = useState('');
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setAddress(snapshot?.location && snapshot.location !== 'about:blank' ? snapshot.location : ''); }, [snapshot?.location]);
  const go = (): void => {
    if (!address.trim()) return;
    const url = addressOf(address);
    editing.current = false;
    setAddress(url);
    onLeave?.();
    void send(() => api.navigate(deviceId, url));
  };
  /** 그림이 로드되면 원본 크기를 알게 되므로 하이라이트를 다시 놓는다 */
  const [loaded, setLoaded] = useState(0);

  // 다른 일이 기기를 쓰는 동안 트리는 지난 화면의 것이다. 사진은 그 트리와 같은 순간이지만 실시간 그림은 벌써 다른 화면이다
  const isTreeOld = !!live && (!!usedBy || !!inUse);
  // 고른 노드의 rect(기기 픽셀)를 표시 좌표로: 그림이 들어간 사각형(여백 제외)과 배율로
  useLayoutEffect(() => {
    const place = (): void => {
      const sc = screenOf();
      const node = snapshot && selectedRef && !isTreeOld ? findNode(snapshot.root, selectedRef) : undefined;
      if (!sc || !node?.rect) { setHighlight(undefined); return; }
      const r = sc.el.getBoundingClientRect();
      const fit = fitRect({ width: r.width, height: r.height }, { width: sc.w, height: sc.h });
      const k = fit.width / sc.w;
      setHighlight({ left: Math.round(fit.x + node.rect.x * k), top: Math.round(fit.y + node.rect.y * k), width: Math.round(node.rect.width * k), height: Math.round(node.rect.height * k) });
    };
    place();
    const target = live ? canvas.current : img.current;
    if (typeof ResizeObserver === 'undefined' || !target) return;
    const ro = new ResizeObserver(place);
    ro.observe(target);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, selectedRef, loaded, live, isTreeOld]);

  const send = async (f: () => Promise<void>): Promise<void> => {
    try { await f(); setProblem(''); onInput?.(); } catch (err) { setProblem(err instanceof Error ? err.message : String(err)); }
  };
  const leave = (button: 'back' | 'home'): void => { onLeave?.(); void send(() => api.button(deviceId, button)); };
  /** 요소 안 표시 좌표 → 기기 픽셀(여백이면 undefined) */
  const devicePoint = (clientX: number, clientY: number): Point | undefined => {
    const sc = screenOf();
    if (!sc) return undefined;
    const r = sc.el.getBoundingClientRect();
    return toDevicePoint({ x: clientX - r.left, y: clientY - r.top }, { width: r.width, height: r.height }, { width: sc.w, height: sc.h });
  };

  const onPointerDown = (e: PointerEvent<HTMLElement>): void => {
    down.current = { p: { x: e.clientX, y: e.clientY }, at: Date.now() };
    e.currentTarget.focus();
  };
  const onPointerUp = (e: PointerEvent<HTMLElement>): void => {
    const start = down.current;
    down.current = undefined;
    if (!start) return;
    const from = devicePoint(start.p.x, start.p.y);
    if (!from) return;
    const moved = Math.hypot(e.clientX - start.p.x, e.clientY - start.p.y);
    if (moved < TAP_SLOP_PX) {
      const hit = snapshot ? nodeAt(snapshot.root, from) : undefined;
      if (hit) onSelectNode?.(hit.ref);
      void send(() => api.tap(deviceId, from.x, from.y));
      return;
    }
    const to = devicePoint(e.clientX, e.clientY);
    if (!to) return;
    const durationMs = Math.min(2_000, Math.max(100, Date.now() - start.at));
    void send(() => api.swipe(deviceId, from, to, durationMs));
  };

  const flushText = (): void => {
    clearTimeout(flushTimer.current);
    const text = buffer.current;
    buffer.current = '';
    if (text) void send(() => api.text(deviceId, text));
  };
  const sendTab = (): void => { flushText(); void send(() => api.key(deviceId, 'tab')); };
  useCommands(api, !!deviceId, { 'device-tab': sendTab });
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    const key = e.key === 'Tab' && e.ctrlKey ? 'tab' : KEY_MAP[e.key];
    if (key) { e.preventDefault(); flushText(); void send(() => api.key(deviceId, key)); return; }
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      buffer.current += e.key;
      clearTimeout(flushTimer.current);
      flushTimer.current = setTimeout(flushText, TEXT_FLUSH_MS);
    }
  };

  return (
    <Stack as="section" aria-label="기기" direction="vertical" gap={3} style={styles.panel}>
      <Stack direction="vertical" gap={1}>
        <Stack direction="horizontal" gap={2} vAlign="center">
          <StackItem size="fill"><Heading level={2} maxLines={1}>기기</Heading></StackItem>
          {onCollapse ? <IconButton label="기기 패널 접기" tooltip="기기 패널 접기" size="sm" variant="ghost" icon={<Icon icon={ChevronDoubleLeftIcon} size="sm" />} onClick={onCollapse} /> : null}
        </Stack>
        {deviceLabel ? <Text type="supporting" color="secondary" maxLines={1}>{deviceLabel}</Text> : null}
        {inUse ? <Text type="supporting" color="secondary" maxLines={2}>다른 테스트 실행이 이 기기를 쓰고 있어요{live ? '' : '. 화면은 10초마다 바뀌어요'}</Text> : null}
        {usedBy ? <Text type="supporting" color="secondary" maxLines={3}>{USE_TEXT[usedBy][0]}{live ? '' : `. ${USE_TEXT[usedBy][1]}`}</Text> : null}
      </Stack>
      {isWeb ? (
        <Stack direction="horizontal" gap={2}>
          <TextInput label="주소" isLabelHidden size="sm" placeholder="https://… 넣고 Enter" value={address}
            onChange={(v) => { editing.current = true; setAddress(v); }}
            onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') { e.preventDefault(); go(); } }} />
          <Button label="이동" size="sm" variant="secondary" style={styles.keep} isDisabled={!address.trim()} onClick={go} />
        </Stack>
      ) : null}
      {live || snapshot ? (
        <Stack direction="vertical" style={styles.frame}>
        {live ? (
          <canvas
            ref={canvas}
            role="img"
            aria-label={`실시간 화면${deviceLabel ? ` ${deviceLabel}` : ''}`}
            tabIndex={0}
            style={styles.screen}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onKeyDown={onKeyDown}
          />
        ) : snapshot ? <img
          ref={img}
          src={`data:image/png;base64,${snapshot!.png}`}
          alt={`기기 화면${deviceLabel ? ` ${deviceLabel}` : ''}`}
          tabIndex={0}
          draggable={false}
          style={styles.screen}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onKeyDown={onKeyDown}
          onLoad={() => setLoaded((n) => n + 1)}
        /> : null}
          {highlight ? <Stack aria-label="선택한 노드 영역" style={{ ...styles.highlight, left: highlight.left, top: highlight.top, width: highlight.width, height: highlight.height }} /> : null}
        </Stack>
      ) : (
        <EmptyState
          isCompact
          icon={<Icon icon={DevicePhoneMobileIcon} size="lg" />}
          title={deviceId ? (error ? '화면을 받지 못했어요' : '화면을 불러오고 있어요') : '연결된 기기가 없어요'}
          description={error ? explain(error).why : isWeb ? '주소를 넣고 이동하면 페이지가 여기 보여요. 여기서 누르고 밀어서 쓸 수 있어요' : deviceId ? '곧 기기 화면이 보여요' : 'Android 기기를 USB로 연결하면 화면이 여기 보여요. 여기서 누르고 밀어서 쓸 수 있어요'}
        />
      )}
      <Stack direction="horizontal" gap={2}>
        <Button label="뒤로" size="sm" variant="secondary" isDisabled={!deviceId} onClick={() => leave('back')} />
        {/* 웹 기기의 home = 마지막으로 연 주소를 새 탭으로(처음 화면) */}
        <Button label={isWeb ? '처음 페이지' : '홈'} size="sm" variant="secondary" isDisabled={!deviceId} onClick={() => leave('home')} />
      </Stack>
      {problem || (snapshot && error) ? <ProblemBanner problem={problem ? { title: '기기에 보내지 못했어요', error: problem } : { title: '새 화면을 받지 못했어요', error }} {...(problem ? { onDismiss: () => setProblem('') } : {})} /> : null}
      {liveNote ? <Tooltip content={liveNote.why}><Text type="supporting" color="secondary">실시간 화면 대신 사진으로 보여 드리고 있어요{liveNote.retrying ? '. 다시 연결하고 있어요' : ''}</Text></Tooltip> : null}
    </Stack>
  );
}
