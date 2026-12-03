/**
 * DSGN-317 (E15 phase 2): reads the screen the way the app declared it — from React's own tree (fibers) — and returns
 * Specimo's measured tree (snapshot format 2): layout, colours, type, and each component's name and props. Imports
 * then use real values, not ones estimated from frames and a screenshot.
 *
 * Runs only inside the app while SpecimoScreenHost shows a Specimo screen (debug builds by default). It reads; it
 * never changes the tree and sends nothing anywhere. Plain JS, and no import of react-native: `flatten`
 * (StyleSheet.flatten) is passed in, so the same code runs in tests.
 */
import { encodeTreeLog } from './tree-log.js';

const ROOT_ID = 'specimo-screen-root';
const KEY_HOOK = '__REACT_DEVTOOLS_GLOBAL_HOOK__';
const MAX_NODES = 4000;

// React Native's own components, and wrappers that are not the app's design-system components.
const BUILT_IN = new Set(['View', 'Text', 'Pressable', 'TouchableOpacity', 'TouchableHighlight', 'TouchableWithoutFeedback', 'TouchableNativeFeedback', 'ScrollView', 'Image', 'ImageBackground', 'TextInput', 'FlatList', 'SectionList', 'VirtualizedList', 'VirtualizedSectionList', 'CellRenderer', 'SafeAreaView', 'KeyboardAvoidingView', 'Modal', 'Switch', 'ActivityIndicator', 'StatusBar', 'RefreshControl', 'PressabilityDebugView', 'SpecimoScreenHost', 'Fragment', 'Suspense']);
const isBuiltIn = (name) => !name || BUILT_IN.has(name) || /^(Animated|RCT|Context|Provider|ForwardRef|Memo|Anonymous|_)/.test(name) || /(Provider|Consumer|Context)$/.test(name);

const NAMED = { white: '#FFFFFF', black: '#000000', red: '#FF0000', green: '#008000', blue: '#0000FF', gray: '#808080', grey: '#808080', yellow: '#FFFF00', orange: '#FFA500', purple: '#800080', pink: '#FFC0CB', transparent: '#00000000' };
const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase();
/** A React Native colour as #RRGGBB or #RRGGBBAA, or null when it isn't one we can write down. */
export function normalizeColor(c) {
  if (typeof c !== 'string') return null;
  const s = c.trim().toLowerCase();
  if (NAMED[s]) return NAMED[s];
  let m = s.match(/^#([0-9a-f]{3,4})$/);
  if (m) return `#${[...m[1]].map((ch) => ch + ch).join('').toUpperCase()}`;
  if (/^#([0-9a-f]{6}|[0-9a-f]{8})$/.test(s)) return s.toUpperCase();
  m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/);
  if (!m) return null;
  const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return `#${hex2(+m[1])}${hex2(+m[2])}${hex2(+m[3])}${a < 1 ? hex2(a * 255) : ''}`;
}

const ALIGN = { 'flex-start': 'start', 'flex-end': 'end', center: 'center', stretch: 'stretch', baseline: 'baseline' };
const JUSTIFY = { 'flex-start': 'start', 'flex-end': 'end', center: 'center', 'space-between': 'space-between', 'space-around': 'space-around', 'space-evenly': 'space-evenly' };
const WEIGHT = { normal: 400, bold: 700 };
const num = (v) => typeof v === 'number' && Number.isFinite(v);
// Read without a place of their own and without a visible effect on a static screen: not reported.
const QUIET = new Set(['overflow', 'display', 'flexShrink', 'flexBasis', 'position', 'zIndex', 'elevation', 'pointerEvents', 'userSelect', 'cursor', 'includeFontPadding', 'textAlignVertical', 'backfaceVisibility', 'tintColor', 'resizeMode', 'objectFit']);

/**
 * A flattened React Native style → the neutral groups. `type` is the node type (view, text, …).
 * @returns {{ layout?: object, style?: object, font?: object, size?: object, margin?: number[], untranslated?: Record<string, number> }}
 */
export function resolveStyle(s, type) {
  s = s && typeof s === 'object' ? s : {};
  const used = new Set();
  const untranslated = {};
  const take = (k) => { used.add(k); return s[k]; };
  const miss = (k) => { untranslated[k] = (untranslated[k] ?? 0) + 1; };
  const out = {};
  const box = (name) => {
    const all = take(name), h = take(`${name}Horizontal`), v = take(`${name}Vertical`);
    const side = (k, alt, axis) => { const x = take(`${name}${k}`) ?? (alt ? take(`${name}${alt}`) : undefined) ?? axis ?? all; return num(x) ? x : 0; };
    const r = [side('Top', null, v), side('Right', 'End', h), side('Bottom', null, v), side('Left', 'Start', h)];
    return r.some((x) => x) ? r : null;
  };
  const color = (k) => { const raw = take(k); if (raw === undefined || raw === null) return undefined; const c = normalizeColor(raw); if (!c) miss(k); return c ?? undefined; };

  const container = type === 'view' || type === 'button' || type === 'scroll';
  if (container) {
    const dir = take('flexDirection');
    if (dir === 'row-reverse' || dir === 'column-reverse') miss('flexDirection');
    const direction = dir === 'row' || dir === 'row-reverse' ? 'row' : 'column';
    const layout = { direction, align: ALIGN[take('alignItems')] ?? 'stretch', justify: JUSTIFY[take('justifyContent')] ?? 'start' };
    const gap = take('gap'), rowGap = take('rowGap'), columnGap = take('columnGap');
    const g = (direction === 'row' ? columnGap : rowGap) ?? gap;
    if (num(g) && g > 0) layout.gap = g;
    const padding = box('padding');
    if (padding) layout.padding = padding;
    if (take('flexWrap') === 'wrap') layout.wrap = true;
    out.layout = layout;
  }
  const style = {};
  const bg = color('backgroundColor');
  if (bg && bg !== '#00000000') style.background = bg;
  const radius = take('borderRadius');
  if (num(radius) && radius > 0) style.radius = radius;
  const bw = take('borderWidth');
  if (num(bw) && bw > 0) { style.borderWidth = bw; const bc = color('borderColor'); if (bc) style.borderColor = bc; } else used.add('borderColor');
  const opacity = take('opacity');
  if (num(opacity) && opacity !== 1) style.opacity = opacity;
  if (Object.keys(style).length) out.style = style;

  if (type === 'text' || type === 'input' || type === 'button') {
    const font = {};
    const size = take('fontSize'); if (num(size)) font.size = size;
    const w = take('fontWeight'); const weight = WEIGHT[w] ?? (w !== undefined ? Number(w) : undefined); if (num(weight)) font.weight = weight;
    const family = take('fontFamily'); if (typeof family === 'string' && family) font.family = family;
    const lh = take('lineHeight'); if (num(lh)) font.lineHeight = lh;
    const align = take('textAlign'); if (['left', 'center', 'right', 'justify'].includes(align)) font.align = align;
    const c = color('color'); if (c) font.color = c;
    if (Object.keys(font).length) out.font = font;
  }

  const size = {};
  for (const axis of ['width', 'height']) {
    const v = take(axis);
    if (num(v)) size[axis] = v; else if (v === '100%') size[axis] = 'fill'; else if (v !== undefined && v !== null && v !== 'auto') miss(axis);
  }
  const grow = take('flexGrow') ?? take('flex');
  if (num(grow) && grow > 0) size.grow = grow;
  if (Object.keys(size).length) out.size = size;
  const margin = box('margin');
  if (margin) out.margin = margin;

  for (const k of Object.keys(s)) if (!used.has(k) && !QUIET.has(k) && s[k] !== undefined && s[k] !== null) miss(k);
  if (Object.keys(untranslated).length) out.untranslated = untranslated;
  return out;
}

const nameOf = (fiber) => {
  const t = fiber?.type;
  if (typeof t === 'function') return t.displayName || t.name || '';
  if (t && typeof t === 'object') { const inner = t.type || t.render; return t.displayName || (typeof inner === 'function' ? inner.displayName || inner.name : inner?.displayName || inner?.render?.name) || ''; }
  return '';
};
const isHost = (fiber) => typeof fiber?.type === 'string';
const isTextFiber = (fiber) => fiber && typeof fiber.memoizedProps === 'string';
function hostType(name, props) {
  if (/TextInput/i.test(name)) return 'input';
  if (/Text/i.test(name)) return 'text';
  if (/Image/i.test(name)) return 'image';
  if (/ScrollView$/i.test(name)) return 'scroll';
  if (props.accessibilityRole === 'button' || props.role === 'button' || (props.accessible && (typeof props.onClick === 'function' || typeof props.onPress === 'function'))) return 'button';
  return 'view';
}
function textOf(fiber, out = []) {
  for (let f = fiber.child; f; f = f.sibling) { if (isTextFiber(f)) out.push(f.memoizedProps); else textOf(f, out); }
  return out;
}
const plainProps = (props) => {
  const out = {};
  for (const [k, v] of Object.entries(props ?? {})) {
    if (k === 'children' || k === 'style' || k === 'testID' || k === 'key' || k === 'ref') continue;
    if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 200)) out[k] = v;
    if (Object.keys(out).length >= 20) break;
  }
  return out;
};

/**
 * The measured tree of what is inside the host view with `rootTestID`, starting the search at any fiber.
 * @param {object | null} fiber
 * @param {{ rootTestID?: string, flatten?: (style: unknown) => object }} [o]
 */
export function collectTree(fiber, o = {}) {
  const rootTestID = o.rootTestID ?? ROOT_ID;
  const flatten = o.flatten ?? ((s) => s);
  let count = 0;
  const find = (f) => {
    for (; f; f = f.sibling) {
      if (isHost(f) && f.memoizedProps?.testID === rootTestID) return f;
      const hit = find(f.child);
      if (hit) return hit;
    }
    return null;
  };
  const root = find(fiber);
  if (!root) return null;

  /** The nodes a fiber chain renders. `pending` is the app component waiting for its first host view. */
  const build = (f, pending) => {
    const out = [];
    for (; f; f = f.sibling) {
      if (count >= MAX_NODES) break;
      if (isTextFiber(f)) continue; // loose strings belong to their Text host
      if (!isHost(f)) {
        const name = nameOf(f);
        out.push(...build(f.child, !isBuiltIn(name) ? { name, props: plainProps(f.memoizedProps) } : pending));
        continue;
      }
      count++;
      const props = f.memoizedProps ?? {};
      const type = hostType(f.type, props);
      const raw = typeof props.style === 'function' ? props.style({ pressed: false }) : props.style;
      const groups = resolveStyle(flatten(raw) ?? {}, type);
      const node = { type };
      if (typeof props.testID === 'string' && props.testID) node.id = props.testID;
      if (type === 'text') { const t = textOf(f).join(''); if (t) node.text = t; else if (typeof props.children === 'string' || typeof props.children === 'number') node.text = String(props.children); }
      const label = props.accessibilityLabel ?? props['aria-label'] ?? (type === 'input' ? props.placeholder : undefined);
      if (typeof label === 'string' && label) node.label = label;
      if (pending) node.component = pending;
      Object.assign(node, groups);
      if (type !== 'text' && type !== 'input' && type !== 'image') {
        const children = build(f.child, null);
        if (children.length) node.children = children;
      }
      out.push(node);
    }
    return out;
  };
  const nodes = build(root.child, null);
  if (nodes.length === 1) return nodes[0];
  return nodes.length ? { type: 'view', children: nodes } : { type: 'view' };
}

/** The current fiber of every mounted root, from the devtools hook; [] when there is no hook. */
export function findRoots() {
  const hook = globalThis[KEY_HOOK];
  if (!hook || typeof hook.getFiberRoots !== 'function' || !hook.renderers) return [];
  const out = [];
  for (const id of hook.renderers.keys()) for (const root of hook.getFiberRoots(id) ?? []) if (root?.current) out.push(root.current);
  return out;
}

/**
 * For builds without React's devtools hook (anything that isn't a dev build): installs a minimal one that remembers
 * committed roots. Import and call it before React Native renders. Returns false when a hook already exists.
 */
export function installReporterHook() {
  if (globalThis[KEY_HOOK]) return false;
  const roots = new Map();
  let next = 0;
  globalThis[KEY_HOOK] = {
    supportsFiber: true,
    renderers: new Map(),
    inject(renderer) { const id = ++next; this.renderers.set(id, renderer); roots.set(id, new Set()); return id; },
    getFiberRoots: (id) => roots.get(id) ?? new Set(),
    onCommitFiberRoot(id, root) { (roots.get(id) ?? roots.set(id, new Set()).get(id)).add(root); },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  };
  return true;
}

/**
 * Prints the measured tree of the Specimo screen that is mounted, for `specimo-rn capture` to read from the device
 * log. Returns false when there is nothing to report (no devtools hook, or no Specimo screen on screen).
 * @param {{ nonce: string, report?: number, flatten?: (style: unknown) => object, log?: (line: string) => void }} o
 */
export function reportTree(o) {
  for (const root of findRoots()) {
    let tree = null;
    try { tree = collectTree(root, { flatten: o.flatten }); } catch { tree = null; }
    if (!tree) continue;
    // eslint-disable-next-line no-console
    for (const line of encodeTreeLog(tree, o.nonce, o.report ?? 1)) (o.log ?? console.log)(line);
    return true;
  }
  return false;
}
