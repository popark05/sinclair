// iOS 크래시 기록(.ips: 첫 줄 머리 JSON + 본문 JSON) → 사람이 읽을 요약과 스택. 기기 식별자(crashReporterKey 등)는 옮기지 않는다.
import type { AppCrash } from '@sinclair/protocol';

interface Frame { imageIndex?: number; imageOffset?: number; symbol?: string; symbolLocation?: number }
interface Image { name?: string; path?: string; uuid?: string }
interface Body {
  captureTime?: string; osVersion?: { train?: string }; bundleInfo?: { CFBundleIdentifier?: string; CFBundleShortVersionString?: string; CFBundleVersion?: string };
  exception?: { type?: string; signal?: string; subtype?: string }; termination?: { namespace?: string; indicator?: string; reasons?: string[]; details?: string[] };
  exceptionReason?: { composed_message?: string }; asi?: Record<string, string[]>;
  lastExceptionBacktrace?: Frame[]; faultingThread?: number; threads?: Array<{ frames?: Frame[] }>; usedImages?: Image[];
}
const FRAMES_MAX = 40;

/** 앱(bundleId)·죽은 시각(ms, 모르면 NaN)·기록. 크래시 기록이 아니면 undefined */
export function parseIosCrash(ips: string): { bundleId: string | undefined; time: number; crash: AppCrash } | undefined {
  const cut = ips.indexOf('\n');
  let head: { bundleID?: string; bug_type?: string }, body: Body;
  try { head = JSON.parse(ips.slice(0, cut)); body = JSON.parse(ips.slice(cut + 1)); } catch { return undefined; }
  if (head.bug_type !== '309') return undefined;
  const images = body.usedImages ?? [];
  const imageOf = (f: Frame): Image | undefined => images[f.imageIndex ?? -1];
  const isOwn = (i: Image | undefined): boolean => i?.path?.includes('/Bundle/Application/') === true;
  const place = (f: Frame): string => `${imageOf(f)?.name ?? '???'} ${f.symbol ? `${f.symbol} + ${f.symbolLocation ?? 0}` : `+ 0x${(f.imageOffset ?? 0).toString(16)}`}`;
  const frames = (list: Frame[] | undefined): string[] => (list ?? []).slice(0, FRAMES_MAX).map((f, i) => `${String(i).padStart(2)} ${place(f)}`);
  const died = body.threads?.[body.faultingThread ?? -1]?.frames;
  // iOS 18 은 Swift fatalError 의 글을 기록에 남기지 않는다(실기): 신호 이름만으로는 모르니 앱 코드의 첫 자리를 함께 준다
  const culprit = (body.lastExceptionBacktrace ?? died)?.find((f) => isOwn(imageOf(f)));
  const messages = Object.values(body.asi ?? {}).flat().filter((t) => typeof t === 'string');
  // 앱이 남긴 말(예외 메시지, Swift 의 Fatal error)이 신호 이름보다 원인을 잘 말한다
  const said = body.exceptionReason?.composed_message ?? messages.find((m) => /fatal error|terminating/i.test(m)) ?? messages[0];
  const signal = [body.exception?.type, body.exception?.signal ? `(${body.exception.signal})` : undefined].filter(Boolean).join(' ');
  const summary = [said, signal, body.exception?.subtype ?? body.termination?.indicator, culprit && `자리 ${place(culprit)}`].filter(Boolean).join(' — ').replace(/\s+/g, ' ') || '알 수 없는 크래시';
  const own = images.filter(isOwn).map((i) => `${i.name} ${i.uuid}`);
  const section = (title: string, lines: string[]): string[] => (lines.length ? ['', `${title}:`, ...lines] : []);
  const detail = [
    `앱 ${body.bundleInfo?.CFBundleIdentifier ?? head.bundleID ?? '?'} ${body.bundleInfo?.CFBundleShortVersionString ?? '?'} (${body.bundleInfo?.CFBundleVersion ?? '?'}), ${body.osVersion?.train ?? 'iOS'}`,
    `예외 ${signal || '?'}${body.exception?.subtype ? ` ${body.exception.subtype}` : ''}`,
    `종료 ${[body.termination?.namespace, body.termination?.indicator, ...(body.termination?.reasons ?? []), ...(body.termination?.details ?? [])].filter(Boolean).join(' ') || '?'}`,
    ...section('앱이 남긴 말', [...(body.exceptionReason?.composed_message ? [body.exceptionReason.composed_message] : []), ...messages]),
    ...section('예외가 던져진 곳', frames(body.lastExceptionBacktrace)),
    ...section(`죽은 스레드 ${body.faultingThread ?? '?'}`, frames(died)),
    // 기호가 없는 줄(+ 0x…)은 이 UUID 의 dSYM 으로 푼다
    ...section('앱 이미지 UUID', own),
  ].join('\n');
  // "2026-12-25 13:34:42.3467 +0900" → ISO
  const t = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)(?:\.(\d+))? ([+-]\d\d)(\d\d)$/.exec(body.captureTime ?? '');
  const time = t ? Date.parse(`${t[1]}T${t[2]}.${(t[3] ?? '0').slice(0, 3)}${t[4]}:${t[5]}`) : NaN;
  return { bundleId: head.bundleID ?? body.bundleInfo?.CFBundleIdentifier, time, crash: { kind: 'crash', ...(body.captureTime ? { at: body.captureTime } : {}), summary, detail } };
}
