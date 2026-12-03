/**
 * Android capture for React Native (DSGN-240): a `uiautomator dump` (the accessibility tree the system already has, no
 * test code in the app) → a Specimo snapshot (format 1, see apps/check/src/native.js). React Native exposes testID as
 * the node's resource-id, so the design's ids come through. Bounds are device pixels; the snapshot is in dp.
 */
export const ROOT_ID = 'specimo-screen-root';

const ATTR = /([\w-]+)="([^"]*)"/g;
const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#10;/g, '\n').replace(/&amp;/g, '&');

/** The `<node …>` elements of a uiautomator XML dump, in document order. */
export function parseUiDump(xml) {
  const nodes = [];
  for (const m of String(xml).matchAll(/<node\b([^>]*?)\/?>/g)) {
    const a = {};
    for (const [, k, v] of m[1].matchAll(ATTR)) a[k] = unescape(v);
    const b = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(a.bounds ?? '');
    if (!b) continue;
    const [x1, y1, x2, y2] = b.slice(1).map(Number);
    // React Native puts testID in the resource-id as is. Ids with a package ("android:id/content", "com.app:id/…")
    // belong to Android or native layouts, not to the design, so they aren't element ids.
    const raw = a['resource-id'] ?? '';
    const rid = raw.includes(':id/') ? '' : raw;
    nodes.push({ cls: a.class ?? '', text: a.text ?? '', desc: a['content-desc'] ?? '', hint: a.hint ?? '', id: rid, clickable: a.clickable === 'true', checkable: a.checkable === 'true', heading: a.heading === 'true', password: a.password === 'true', box: [x1, y1, x2 - x1, y2 - y1] });
  }
  return nodes;
}

/** Android class (as React Native sets it for each accessibilityRole) → the snapshot role. */
export function roleOf(n) {
  const c = n.cls.split('.').pop();
  if (n.heading) return 'heading';
  if (c === 'EditText') return 'textbox';
  if (c === 'Switch' || c === 'ToggleButton') return 'switch';
  if (c === 'CheckBox' || (n.checkable && c !== 'RadioButton')) return 'checkbox';
  if (c === 'Button' || c === 'ImageButton') return 'button';
  if (c === 'ImageView') return 'image';
  if (c === 'TextView') return 'text';
  // accessibilityRole="header" arrives as a plain android.view.View that has text (uiautomator doesn't print the
  // heading flag); ordinary <Text> is a TextView.
  if (n.cls === 'android.view.View' && n.text) return 'heading';
  return null;
}

const r2 = (v) => Math.round(v * 100) / 100;

/**
 * @param {{ nodes: ReturnType<typeof parseUiDump>, density: number, screen: string, state?: string, theme?: 'light'|'dark', image?: string }} o
 *   density = the display's dpi (`adb shell wm density`), so 1 dp = density / 160 px.
 */
export function toSnapshot(o) {
  const root = o.nodes.find((n) => n.id === ROOT_ID);
  if (!root) throw new Error(`No view with testID "${ROOT_ID}" on screen: is SpecimoScreenHost showing "${o.screen}"?`);
  const missing = o.nodes.find((n) => n.id === 'specimo-screen-missing');
  if (missing) throw new Error(missing.text || `Screen "${o.screen}" isn't registered in SpecimoScreenHost`);
  const s = o.density / 160;
  // The screen area: the root, minus the system bars (designs have no status bar or gesture bar).
  const top = Math.max(root.box[1], o.insets?.top ?? 0);
  const bottom = Math.min(root.box[1] + root.box[3], o.insets?.bottom ?? Infinity);
  const [ax, ay, aw, ah] = [root.box[0], top, root.box[2], bottom - top];
  const inside = (b) => b[2] > 0 && b[3] > 0 && b[0] < ax + aw && b[0] + b[2] > ax && b[1] < ay + ah && b[1] + b[3] > ay;
  const within = (b, c) => b[0] >= c[0] && b[1] >= c[1] && b[0] + b[2] <= c[0] + c[2] && b[1] + b[3] <= c[1] + c[3];
  // A control with no label of its own is named by the text inside it, as TalkBack reads it; that text is then part of
  // the control, not a separate element.
  const consumed = new Set();
  const named = new Map();
  for (const n of o.nodes) {
    const role = roleOf(n);
    if (!['button', 'checkbox', 'switch'].includes(role ?? '')) continue;
    const inner = o.nodes.filter((m) => m !== n && roleOf(m) === 'text' && m.text && within(m.box, n.box));
    if (!inner.length) continue;
    const own = n.desc || n.text;
    if (!own) named.set(n, inner.map((m) => m.text).join(' '));
    // React Native already copies the label into the control's content-desc: its inner text is the same words.
    for (const m of inner) if (!m.id && (!own || own.includes(m.text))) consumed.add(m);
  }
  const elements = [];
  for (const n of o.nodes) {
    if (n === root || consumed.has(n) || !inside(n.box)) continue;
    const role = roleOf(n);
    const label = n.desc || n.text || named.get(n) || n.hint;
    if (!n.id && !label && role !== 'textbox' && role !== 'switch' && role !== 'checkbox') continue;
    const [x, y, w, h] = n.box;
    elements.push({
      id: n.id || null,
      role,
      label,
      text: role === 'textbox' ? null : n.text || named.get(n) || null,
      ...(role === 'textbox' && n.hint ? { placeholder: n.hint } : {}),
      frame: [r2((x - ax) / s), r2((y - ay) / s), r2(w / s), r2(h / s)],
    });
  }
  return {
    // DSGN-317: format 2 = format 1 plus the measured tree the app reported.
    format: o.tree ? 2 : 1,
    ...(o.tree ? { tree: o.tree } : {}),
    platform: 'android',
    source: 'react-native',
    screen: o.screen,
    state: o.state ?? 'default',
    theme: o.theme ?? 'light',
    width: r2(aw / s),
    height: r2(ah / s),
    image: o.image ?? null,
    crop: [ax, ay, aw, ah],
    scale: s,
    elements,
  };
}

/** `wm density` output → dpi (an override wins over the physical value). */
export function parseDensity(out) {
  const o = /Override density:\s*(\d+)/.exec(out);
  const p = /Physical density:\s*(\d+)/.exec(out);
  const v = Number((o ?? p)?.[1]);
  if (!v) throw new Error(`Couldn't read the display density from: ${out.trim().slice(0, 80)}`);
  return v;
}

/** `dumpsys window` → the screen rows the system bars cover: { top, bottom } in px (bottom = top of the gesture/nav bar). */
export function parseInsets(out) {
  const frame = (type) => {
    const m = new RegExp(`type=${type} frame=\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\] visible=true`).exec(out);
    return m ? m.slice(1).map(Number) : null;
  };
  const st = frame('statusBars');
  const nav = frame('navigationBars');
  return { top: st ? st[3] : 0, bottom: nav && nav[1] > 0 ? nav[1] : Infinity };
}
