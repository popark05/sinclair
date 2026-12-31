// 오류가 난 순간의 기록 전체: 지도 아래에 열린다. 로그에는 계정이나 토큰이 섞일 수 있어 이 컴퓨터의 파일에서 읽기만 한다.
import { useEffect, useState, type CSSProperties } from 'react';
import { Stack, StackItem } from '@astryxdesign/core/Layout';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Text } from '@astryxdesign/core/Text';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { ipcErrorMessage } from './labels.ts';

const styles: Record<string, CSSProperties> = {
  sheet: { height: '44%', minHeight: 200, borderTop: '1px solid var(--color-border-emphasized)', background: 'var(--color-background-surface)' },
  bar: { borderBottom: '1px solid var(--color-border)', flexShrink: 0 },
  text: { flex: 1, minHeight: 0, margin: 0, overflow: 'auto', padding: 'var(--spacing-2) var(--spacing-3)', font: '12px/1.65 ui-monospace, "SF Mono", Monaco, Consolas, monospace', color: 'var(--color-text-primary)' },
  own: { background: 'var(--color-background-red)', color: 'var(--color-text-red)' },
};

/** 앱의 코드가 있는 줄: 어디서 났는지가 여기 있다 */
const isOwn = (line: string, app: string): boolean => app !== '' && /^\s*(at |- )/.test(line) && line.includes(app);

export function LogSheet({ title, app, load, onClose }: { title: string; /** 앱 id. 그 앱의 코드 줄을 두드러지게 */ app: string; load: () => Promise<string | null>; onClose: () => void }) {
  const [text, setText] = useState<string>();
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  useEffect(() => {
    let alive = true;
    setText(undefined); setError(''); setCopied('');
    load().then((t) => { if (alive) { if (t === null) setError('기록 파일이 없어요'); else setText(t); } }, (e: unknown) => { if (alive) setError(`기록을 읽지 못했어요: ${ipcErrorMessage(e)}`); });
    return () => { alive = false; };
  }, [load]);
  const copy = (): void => { void navigator.clipboard.writeText(text ?? '').then(() => setCopied('복사했어요'), () => setCopied('복사하지 못했어요')); };
  return (
    <Stack as="section" aria-label="그 순간의 로그" direction="vertical" style={styles.sheet} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <Stack direction="horizontal" gap={2} paddingInline={3} paddingBlock={1} vAlign="center" style={styles.bar}>
        <StackItem size="fill"><Text weight="semibold" maxLines={1}>{title}</Text></StackItem>
        {copied ? <Text type="supporting" color="secondary" role="status">{copied}</Text> : null}
        <Button label="복사" size="sm" variant="ghost" isDisabled={!text} onClick={copy} />
        <IconButton label="로그 닫기" tooltip="로그 닫기" size="sm" variant="ghost" icon={<Icon icon={XMarkIcon} size="sm" />} onClick={onClose} />
      </Stack>
      <Stack as="pre" tabIndex={0} aria-label="로그 내용" style={styles.text}>
        {error || (text === undefined ? '읽고 있어요' : text.split('\n').map((l, i) => <Stack as="code" key={i} style={isOwn(l, app) ? styles.own : undefined}>{l || ' '}</Stack>))}
      </Stack>
    </Stack>
  );
}
