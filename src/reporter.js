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
const BUILT_IN = new Set(['View', 'Text', 'Pressable', 'TouchableOpacity', 'TouchableHighlight', 'TouchableWithoutFeedback', 'TouchableNativeFeedback', 'ScrollView', 'Image', 'ImageBackground', 'TextInput', 'FlatList', 'SectionList', 'VirtualizedList', 'VirtualizedSectionList', 'CellRenderer', 'SafeAreaView', 'KeyboardAvoidingView', 'Modal', 'Switch', 'ActivityIndicator', 'StatusBar', 'RefreshControl', 'PressabilityDebugView', 'SpecimoScreenHost', 'Fragment', 'Suspense',
  // React Navigation, react-native-screens, safe-area-context, gesture-handler
  'NavigationContainer', 'NavigationContainerInner', 'BaseNavigationContainer', 'EnsureSingleNavigator', 'PreventRemoveProvider', 'NavigationContent', 'StaticContainer', 'SceneView', 'NativeStackNavigator', 'NativeStackView', 'NativeStackViewInner', 'ScreenStack', 'ScreenStackItem', 'ScreenStackHeaderConfig', 'ScreenContentWrapper', 'DebugContainer', 'InnerScreen', 'Screen', 'ScreenContainer', 'Suspender', 'Freeze', 'DelayedFreeze', 'SafeAreaProvider', 'SafeAreaProviderCompat', 'SafeAreaView', 'SafeAreaInsetsContext', 'FrameSizeProvider', 'FrameSizeProviderInner', 'FrameSizeListenerNativeFallback', 'GestureHandlerRootView', 'ThemeProvider', 'CssInterop', 'ErrorBoundary',
  // React Native internals behind the public components
  'InternalTextInput', 'NativePressableText', 'TextAncestor', 'ScrollViewStickyHeader',
  // react-native-svg: a drawing is one picture, its parts are not components
  'Svg', 'G', 'Path', 'Circle', 'Rect', 'Line', 'Polygon', 'Polyline', 'Ellipse', 'Defs', 'LinearGradient', 'RadialGradient', 'Stop', 'ClipPath', 'Mask', 'Use', 'Symbol', 'SvgText', 'TSpan', 'Pattern', 'Image as SvgImage']);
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
const QUIET = new Set(['overflow', 'display', 'flexShrink', 'flexBasis', 'textDecorationColor', 'textDecorationStyle', 'borderStyle', 'borderCurve', 'fontVariant', 'verticalAlign', 'letterSpacing', 'textDecorationLine', 'zIndex', 'elevation', 'pointerEvents', 'userSelect', 'cursor', 'includeFontPadding', 'textAlignVertical', 'backfaceVisibility', 'tintColor', 'resizeMode', 'objectFit']);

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
  } else {
    // Text fields and text carry their own padding; they are not flex containers.
    const padding = box('padding');
    if (padding) out.layout = { padding };
  }
  const style = {};
  const bg = color('backgroundColor');
  if (bg && bg !== '#00000000') style.background = bg;
  const all = take('borderRadius');
  const corner = (k, alt) => { const v = take(`border${k}Radius`) ?? take(`border${alt}Radius`) ?? all; return num(v) && v > 0 ? v : 0; };
  const corners = [corner('TopLeft', 'TopStart'), corner('TopRight', 'TopEnd'), corner('BottomRight', 'BottomEnd'), corner('BottomLeft', 'BottomStart')];
  if (corners.some((v) => v)) style.radius = corners.every((v) => v === corners[0]) ? corners[0] : corners;
  const bw = take('borderWidth');
  const side = (k) => { const v = take(`border${k}Width`) ?? bw; return num(v) && v > 0 ? v : 0; };
  const sides = [side('Top'), side('Right'), side('Bottom'), side('Left')];
  const sideColors = ['Top', 'Right', 'Bottom', 'Left'].map((k) => take(`border${k}Color`));
  if (sides.some((v) => v)) {
    style.borderWidth = sides.every((v) => v === sides[0]) ? sides[0] : sides;
    const raw = s.borderColor ?? sideColors[sides.findIndex((v) => v)] ?? sideColors.find((c) => c);
    const bc = raw === undefined || raw === null ? undefined : normalizeColor(raw);
    used.add('borderColor');
    if (bc) style.borderColor = bc; else if (raw !== undefined && raw !== null) miss('borderColor');
  } else used.add('borderColor');
  const shadowColor = take('shadowColor'), shadowOpacity = take('shadowOpacity'), shadowRadius = take('shadowRadius'), shadowOffset = take('shadowOffset');
  if (shadowColor !== undefined && num(shadowOpacity) && shadowOpacity > 0) {
    const base = normalizeColor(shadowColor);
    if (base) style.shadow = { x: num(shadowOffset?.width) ? shadowOffset.width : 0, y: num(shadowOffset?.height) ? shadowOffset.height : 0, blur: num(shadowRadius) ? shadowRadius : 0, color: `${base.slice(0, 7)}${hex2(shadowOpacity * (base.length === 9 ? parseInt(base.slice(7), 16) : 255))}` };
    else miss('shadowColor');
  }
  // A shadow that could not be written down (no colour or opacity given, as on Android elevation-only styles) is named.
  if (!style.shadow && shadowOpacity !== 0) for (const [k, v] of Object.entries({ shadowColor, shadowOpacity, shadowRadius, shadowOffset })) if (v !== undefined && v !== null && k !== 'shadowColor') miss(k);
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
    const ls = take('letterSpacing'); if (num(ls) && ls !== 0) font.letterSpacing = ls;
    const deco = take('textDecorationLine'); if (deco === 'underline' || deco === 'line-through') font.decoration = deco; else if (deco && deco !== 'none') miss('textDecorationLine');
    if (Object.keys(font).length) out.font = font;
  }

  const size = {};
  for (const axis of ['width', 'height']) {
    const v = take(axis);
    if (num(v)) size[axis] = v; else if (v === '100%') size[axis] = 'fill'; else if (v !== undefined && v !== null && v !== 'auto') miss(axis);
  }
  const flexGrow = take('flexGrow'), flex = take('flex');
  const grow = flexGrow ?? flex;
  if (num(grow) && grow > 0) size.grow = grow;
  for (const k of ['minWidth', 'minHeight', 'maxWidth', 'maxHeight']) { const v = take(k); if (num(v)) size[k] = v; else if (v !== undefined && v !== null && v !== 'auto') miss(k); }
  const self = take('alignSelf'); if (ALIGN[self]) size.self = ALIGN[self];
  if (Object.keys(size).length) out.size = size;
  const margin = box('margin');
  if (margin) out.margin = margin;
  // position: only absolute layers leave the flow; relative offsets are rare and not carried over.
  const position = take('position');
  const insets = { top: take('top'), right: take('right') ?? take('end'), bottom: take('bottom'), left: take('left') ?? take('start') };
  if (position === 'absolute') { const p = {}; for (const [k, v] of Object.entries(insets)) if (num(v)) p[k] = v; out.position = p; }
  else for (const [k, v] of Object.entries(insets)) if (num(v) && v !== 0) miss(k);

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
  if (/^RNSVG/i.test(name)) return 'image';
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
 * @param {{ rootTestID?: string, flatten?: (style: unknown) => object, measure?: (fiber: object) => number[] | null }} [o]
 *   `measure` returns a host view's frame [x, y, w, h] in the window (default: the view's own bounding rect, where the
 *   platform offers it). Frames in the tree are relative to the screen root.
 */
export function collectTree(fiber, o = {}) {
  const rootTestID = o.rootTestID ?? ROOT_ID;
  const flatten = o.flatten ?? ((s) => s);
  const measure = o.measure ?? measureFiber;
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
  const origin = measure(root);
  const r2 = (v) => Math.round(v * 100) / 100;
  const frameOf = (f) => { const m = origin ? measure(f) : null; return m ? [r2(m[0] - origin[0]), r2(m[1] - origin[1]), r2(m[2]), r2(m[3])] : null; };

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
      // A text field shows its placeholder; its accessible name is the label.
      if (type === 'input' && typeof props.placeholder === 'string' && props.placeholder) node.text = props.placeholder;
      const label = props.accessibilityLabel ?? props['aria-label'];
      if (typeof label === 'string' && label) node.label = label;
      const frame = frameOf(f);
      if (frame) node.frame = frame;
      if (pending) node.component = pending;
      Object.assign(node, groups);
      if (type !== 'text' && type !== 'input' && type !== 'image') {
        const children = build(f.child, null);
        if (children.length) node.children = children;
        // A native safe-area view pads its content itself, outside the styles React knows: read the inset from frames.
        if (/SafeAreaView/i.test(f.type) && frame && children[0]?.frame) {
          const top = r2(Math.min(...children.filter((c) => c.frame && !c.position).map((c) => c.frame[1])) - frame[1]);
          if (top > 0.5) { const p = node.layout?.padding ?? [0, 0, 0, 0]; node.layout = { ...(node.layout ?? {}), padding: [Math.max(p[0], top), p[1], p[2], p[3]] }; }
        }
      }
      out.push(node);
    }
    return out;
  };
  const nodes = build(root.child, null);
  if (nodes.length === 1) return nodes[0];
  return nodes.length ? { type: 'view', children: nodes } : { type: 'view' };
}

/** A host view's frame in the window, where the platform can give it synchronously (the new architecture). */
function measureFiber(fiber) {
  try {
    const sn = fiber?.stateNode;
    const view = sn?.canonical?.publicInstance ?? sn?.publicInstance ?? sn;
    const r = view?.unstable_getBoundingClientRect?.() ?? view?.getBoundingClientRect?.();
    return r && num(r.width) && num(r.height) ? [r.x ?? r.left ?? 0, r.y ?? r.top ?? 0, r.width, r.height] : null;
  } catch { return null; }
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
  const tree = readTree(o);
  if (!tree) return false;
  // eslint-disable-next-line no-console
  for (const line of encodeTreeLog(tree, o.nonce, o.report ?? 1)) (o.log ?? console.log)(line);
  return true;
}

/**
 * The measured tree of the Specimo screen that is on screen now, or null.
 * @param {{ flatten?: (style: unknown) => object }} [o]
 */
export function readTree(o = {}) {
  for (const root of findRoots()) {
    let tree = null;
    try { tree = collectTree(root, { flatten: o.flatten }); } catch { tree = null; }
    if (tree) return tree;
  }
  return null;
}
