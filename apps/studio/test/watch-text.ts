// 그리는 사이의 모습까지 본다: act 는 effect 까지 몰아 끝내서, 화면에 잠깐 그려졌다 바뀌는 것을 감춘다.
// act 없이 일을 시키고, React 가 DOM 을 고칠 때마다 그때의 글자를 모은다.
export async function watchText(node: Element, read: () => string, cause: () => void): Promise<string[]> {
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined }, before = env.IS_REACT_ACT_ENVIRONMENT, texts: string[] = [];
  const watch = new MutationObserver(() => texts.push(read()));
  watch.observe(node, { childList: true, subtree: true, characterData: true });
  env.IS_REACT_ACT_ENVIRONMENT = false;
  try { cause(); await new Promise((r) => setTimeout(r, 100)); } finally { env.IS_REACT_ACT_ENVIRONMENT = before; watch.disconnect(); }
  return texts;
}
