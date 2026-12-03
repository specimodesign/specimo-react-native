// DSGN-317: the reporter reads the screen from React's own tree (fibers), the way the app declared it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { collectTree, findRoots, installReporterHook, resolveStyle } from '../src/reporter.js';

// The tree the importer's tests expect. This package is released from its own repo, so it carries a copy; in the
// monorepo the copy must equal the importer's fixture.
const card = JSON.parse(readFileSync(new URL('./fixtures-card-tree.json', import.meta.url), 'utf8'));
const importerFixture = new URL('../../../check/test/fixtures-card-tree.json', import.meta.url);

test('the fixture is the same tree the importer is tested with', { skip: !existsSync(importerFixture) && 'outside the monorepo' }, () => {
  assert.deepEqual(card, JSON.parse(readFileSync(importerFixture, 'utf8')));
});
// Plain-object fibers: { type, memoizedProps, child, sibling }; strings become text fibers (tag 6).
const f = (type, props, ...kids) => {
  const fiber = { type, memoizedProps: props ?? {}, child: null, sibling: null };
  const list = kids.flat().map((k) => (typeof k === 'string' ? { tag: 6, type: null, memoizedProps: k, child: null, sibling: null } : k));
  list.forEach((k, i) => { if (i === 0) fiber.child = k; else list[i - 1].sibling = k; });
  return fiber;
};
const flatten = (s) => (Array.isArray(s) ? Object.assign({}, ...s.flat(Infinity).filter(Boolean)) : s);
// Components as React sees them: functions, and memo/forwardRef wrappers around functions.
function View() {} function Text() {} function Pressable() {} function Screen() {} function PrimaryButton() {} function SpecimoScreenHost() {}
const EventCard = { $$typeof: Symbol.for('react.memo'), type: function EventCard() {} };
const view = (props, ...kids) => f(View, props, f('RCTView', props, ...kids));
const text = (style, s) => f(Text, { style }, f('RCTText', { style }, s));

const styles = {
  card: { padding: 16, gap: 12, backgroundColor: '#F4F1EA', borderRadius: 12, borderWidth: 1, borderColor: '#D9D4C7' },
  button: { backgroundColor: '#3355FF', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 20 },
};
const pressedCalls = [];
const buttonHostProps = { testID: 'buy', accessible: true, onClick() {}, style: styles.button };
const app = f(SpecimoScreenHost, {},
  f('RCTView', { style: { flex: 1, paddingTop: 24 } },
    f('RCTText', {}, 'outside the screen'),
    f('RCTView', { testID: 'specimo-screen-root', style: { flex: 1 } },
      f(Screen, {},
        view({ style: { paddingHorizontal: 24, paddingTop: 40, backgroundColor: '#fff', flex: 1 } },
          f(EventCard, { event: { title: 'Jazz night' } },
            view({ testID: 'event-card', style: styles.card },
              text({ fontSize: 22, fontWeight: '700', color: '#1B1B1F' }, 'Jazz night'),
              text([{ fontSize: 15 }, { color: '#5B5B66' }], 'Piec Art, 20:00'),
              view({ style: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' } },
                text({ fontSize: 15 }, 'From 40 zł'),
                f(PrimaryButton, { title: 'Buy ticket', testID: 'buy', onPress() {} },
                  f(Pressable, { testID: 'buy', style: (state) => { pressedCalls.push(state); return styles.button; } },
                    f(View, buttonHostProps,
                      f('RCTView', buttonHostProps,
                        text({ color: '#fff', fontSize: 16, fontWeight: '600', fontFamily: 'Inter-SemiBold' }, 'Buy ticket')))))))))))));

test('the reference screen: the tree the importer expects, with component names and props', () => {
  assert.deepEqual(collectTree(app, { flatten }), card);
});

test('nothing outside the screen root leaks in; no root means no tree', () => {
  assert.ok(!JSON.stringify(collectTree(app, { flatten })).includes('outside the screen'));
  assert.equal(collectTree(f('RCTView', {}, f('RCTText', {}, 'hi')), { flatten }), null);
  assert.equal(collectTree(null, { flatten }), null);
});

test('several things directly in the root are wrapped in one view; text pieces are joined', () => {
  const t = collectTree(f('RCTView', { testID: 'specimo-screen-root' }, f('RCTText', {}, 'Total: ', f('RCTVirtualText', { style: { fontWeight: 'bold' } }, '40'), ' zł'), f('RCTView', {})), { flatten });
  assert.equal(t.type, 'view');
  assert.deepEqual(t.children.map((c) => c.type), ['text', 'view']);
  assert.equal(t.children[0].text, 'Total: 40 zł');
});

test('styles resolve to the neutral groups, with React Native defaults written out', () => {
  assert.deepEqual(resolveStyle({ paddingHorizontal: 20, paddingVertical: 12 }, 'view').layout.padding, [12, 20, 12, 20]);
  assert.deepEqual(resolveStyle({ padding: 8, paddingTop: 2, paddingStart: 4 }, 'view').layout.padding, [2, 8, 8, 4]);
  assert.deepEqual(resolveStyle({}, 'view').layout, { direction: 'column', align: 'stretch', justify: 'start' });
  assert.deepEqual(resolveStyle({ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', flexWrap: 'wrap', columnGap: 6 }, 'view').layout, { direction: 'row', align: 'end', justify: 'center', gap: 6, wrap: true });
  assert.deepEqual(resolveStyle({ flex: 1 }, 'view').size, { grow: 1 });
  assert.deepEqual(resolveStyle({ width: '100%', height: 44 }, 'view').size, { width: 'fill', height: 44 });
  assert.deepEqual(resolveStyle({ marginTop: 8, marginHorizontal: 4 }, 'view').margin, [8, 4, 0, 4]);
  assert.equal(resolveStyle({ fontWeight: 'bold' }, 'text').font.weight, 700);
  assert.equal(resolveStyle({ fontWeight: 'normal' }, 'text').font.weight, 400);
  assert.deepEqual(resolveStyle({ fontSize: 16, lineHeight: 20, textAlign: 'center', color: 'white' }, 'text').font, { size: 16, lineHeight: 20, align: 'center', color: '#FFFFFF' });
  assert.equal(resolveStyle({ backgroundColor: 'rgba(51,85,255,0.5)' }, 'view').style.background, '#3355FF80');
  assert.equal(resolveStyle({ backgroundColor: 'rgb(51, 85, 255)' }, 'view').style.background, '#3355FF');
  assert.equal(resolveStyle({ backgroundColor: '#abc' }, 'view').style.background, '#AABBCC');
  assert.deepEqual(resolveStyle({ borderWidth: 1, borderColor: '#D9D4C7', borderRadius: 12, opacity: 0.5 }, 'view').style, { radius: 12, borderWidth: 1, borderColor: '#D9D4C7', opacity: 0.5 });
  assert.ok(!('layout' in resolveStyle({}, 'text')), 'text has no layout group');
});

test('what the format has no place for is named, never dropped silently', () => {
  const r = resolveStyle({ transform: [{ rotate: '3deg' }], shadowOffset: { width: 0, height: 2 }, backgroundColor: 'papayawhip', width: '50%', overflow: 'hidden' }, 'view');
  assert.deepEqual(r.untranslated, { transform: 1, shadowOffset: 1, backgroundColor: 1, width: 1 });
  assert.ok(!r.style?.background);
});

test('a style given as a function is called once with the resting state', () => {
  pressedCalls.length = 0;
  const t = collectTree(f('RCTView', { testID: 'specimo-screen-root' }, f('RCTView', { style: (s) => { pressedCalls.push(s); return { backgroundColor: '#000000' }; } })), { flatten });
  assert.deepEqual(pressedCalls, [{ pressed: false }]);
  assert.equal(t.style.background, '#000000');
});

test('findRoots: none without a hook; the roots of every renderer with one; our own hook records commits', () => {
  delete globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  assert.deepEqual(findRoots(), []);
  globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { renderers: new Map([[1, {}], [2, {}]]), getFiberRoots: (id) => new Set(id === 1 ? [{ current: app }] : []) };
  assert.deepEqual(findRoots(), [app]);
  delete globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  assert.equal(installReporterHook(), true);
  const hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  const id = hook.inject({});
  const fiberRoot = { current: app };
  hook.onCommitFiberRoot(id, fiberRoot);
  hook.onCommitFiberRoot(id, fiberRoot); // every commit of the same root
  assert.deepEqual(findRoots(), [app]);
  assert.equal(installReporterHook(), false, 'an existing hook is left alone');
  delete globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;
});
