// Android 문자열 리소스를 읽는 만큼의 XML. 외부 의존 없음. 깨진 파일은 일부만 읽지 않고 통째로 버린다 — 반쯤 읽은 값은 틀린 근거가 된다.
const NAME = '[\\p{L}_:][\\p{L}\\p{M}\\p{N}_:.\\-·]*';
const TOKEN = new RegExp([
  '<!--(?:(?!--)[^])*-->', '<!\\[CDATA\\[(?<cdata>[^]*?)\\]\\]>', '<\\?(?<pi>' + NAME + ')(?:\\s[^]*?)?\\?>',
  '<!DOCTYPE(?<doctype>(?:[^\\[\\]<>"\']|"[^"]*"|\'[^\']*\'|\\[(?:<!--(?:(?!--)[^])*-->|"[^"]*"|\'[^\']*\'|[^\\]"\'])*\\])*)>',
  '</(?<close>' + NAME + ')\\s*>', '<(?<open>' + NAME + ')(?<attrs>(?:\\s+' + NAME + '\\s*=\\s*(?:"[^"<]*"|\'[^\'<]*\'))*)\\s*(?<empty>/?)>', '(?<text>[^<]+)',
].join('|'), 'uy');
const ATTR = new RegExp(`(${NAME})\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'gu');
const ENTITY = new RegExp(`<!ENTITY\\s+(${NAME})\\s+(?:"([^"]*)"|'([^']*)')\\s*>`, 'gu');
const DECLARATION = /^<\?xml\s+version\s*=\s*(["'])1\.\d+\1(?:\s+encoding\s*=\s*(["'])[A-Za-z][A-Za-z0-9._-]*\2)?(?:\s+standalone\s*=\s*(["'])(?:yes|no)\3)?\s*\?>/;
// XML 1.0 이 허락하지 않는 글자
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/;
const MAX_DEPTH = 8, MAX_EXPANDED = 100_000;

/** `&…;` 풀기. 모르는 이름이나 잘못된 & 이면 undefined */
function resolve(s: string, entities: ReadonlyMap<string, string>, depth = 0): string | undefined {
  if (!s.includes('&')) return s;
  if (depth > MAX_DEPTH) return undefined;
  let bad = false;
  const out = s.replace(/&([^&;]*)(;?)/g, (_m, name: string, end: string) => {
    if (!end) { bad = true; return ''; }
    const code = /^#x([0-9a-fA-F]+)$/.exec(name) ?? /^#(\d+)$/.exec(name);
    if (code) {
      const n = parseInt(code[1]!, name[1] === 'x' ? 16 : 10);
      if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) || FORBIDDEN.test(String.fromCodePoint(n))) { bad = true; return ''; }
      return String.fromCodePoint(n);
    }
    const known = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name];
    if (known !== undefined) return known;
    const value = entities.get(name);
    const inner = value === undefined || value.includes('<') ? undefined : resolve(value, entities, depth + 1);
    if (inner === undefined) { bad = true; return ''; }
    return inner;
  });
  return bad || out.length > MAX_EXPANDED + s.length ? undefined : out;
}

export interface StringItem { name: string; text: string }

/** 문서 순서대로 `<string name="…">` 와 그 안의 글자 전부(안쪽 태그의 글자도). 올바른 XML 이 아니면 undefined */
export function stringItems(source: string): StringItem[] | undefined {
  const xml = source.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  if (FORBIDDEN.test(xml)) return undefined;
  const entities = new Map<string, string>();
  const items: StringItem[] = [];
  const open: Array<{ tag: string; prefixes: ReadonlySet<string>; plain: boolean; item?: StringItem }> = [];
  let done = false;
  const add = (t: string): void => { for (const o of open) if (o.item) o.item.text += t; };
  TOKEN.lastIndex = 0;
  for (let at = 0; at < xml.length; at = TOKEN.lastIndex) {
    const g = TOKEN.exec(xml)?.groups; // 주석은 어느 묶음에도 들지 않아 그냥 지나간다
    if (!g) return undefined;
    if (g.text !== undefined) {
      if (!open.length) { if (/[^\s]/.test(g.text)) return undefined; continue; }
      const t = g.text.includes(']]>') ? undefined : resolve(g.text, entities);
      if (t === undefined) return undefined;
      add(t);
    } else if (g.cdata !== undefined) { if (!open.length) return undefined; add(g.cdata); }
    else if (g.pi !== undefined) { if (g.pi.toLowerCase() === 'xml' && (at !== 0 || !DECLARATION.test(xml))) return undefined; }
    else if (g.doctype !== undefined) {
      if (open.length || done) return undefined;
      for (const [, name, a, b] of g.doctype.matchAll(ENTITY)) if (!entities.has(name!)) entities.set(name!, a ?? b!);
    } else if (g.close !== undefined) { if (open.pop()?.tag !== g.close) return undefined; done = !open.length; }
    else if (g.open !== undefined) {
      if (done) return undefined;
      const attrs = new Map<string, string>();
      for (const [, name, a, b] of g.attrs!.matchAll(ATTR)) {
        const value = resolve((a ?? b)!.replace(/[\t\n]/g, ' '), entities);
        if (value === undefined || attrs.has(name!)) return undefined;
        attrs.set(name!, value);
      }
      const outer = open.at(-1);
      const declared = [...attrs.keys()].filter((k) => k.startsWith('xmlns:')).map((k) => k.slice(6));
      const prefixes = declared.length ? new Set([...(outer?.prefixes ?? ['xml']), ...declared]) : outer?.prefixes ?? new Set(['xml']);
      const known = (n: string): boolean => { const p = n.split(':'); return p.length === 1 || (p.length === 2 && !!p[0] && !!p[1] && (p[0] === 'xmlns' || prefixes.has(p[0]))); };
      if (!known(g.open) || ![...attrs.keys()].every(known)) return undefined;
      // 기본 이름 공간을 바꾼 파일의 <string> 은 리소스가 아니다
      const plain = attrs.has('xmlns') ? attrs.get('xmlns') === '' : outer?.plain ?? true;
      const item = g.open === 'string' && plain ? { name: attrs.get('name') ?? '', text: '' } : undefined;
      if (item) items.push(item);
      if (g.empty) done = !open.length;
      else open.push({ tag: g.open, prefixes, plain, ...(item ? { item } : {}) });
    }
  }
  return done ? items : undefined;
}
