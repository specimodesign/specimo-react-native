import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PNG } from 'pngjs';
import { parseUiDump, toSnapshot, parseDensity, parseInsets, roleOf } from '../src/android.mjs';
import { cropAndScale } from '../src/image.mjs';
import { parseSpecimoUrl } from '../src/url.js';

const xml = fs.readFileSync(new URL('./fixtures-window.xml', import.meta.url), 'utf8');

test('deep links: screen, state and data; anything else is ignored', () => {
  assert.deepEqual(parseSpecimoUrl('myapp://specimo/sign-in?state=error&data=empty'), { screen: 'sign-in', state: 'error', data: 'empty' });
  assert.deepEqual(parseSpecimoUrl('my.app+dev://specimo/check%20out/'), { screen: 'check out', state: 'default', data: undefined });
  assert.deepEqual(parseSpecimoUrl('myapp://specimo/cart?state=empty&locale=fr-CA'), { screen: 'cart', state: 'empty', data: undefined, locale: 'fr-CA' });
  assert.deepEqual(parseSpecimoUrl('myapp://specimo/a?inset=51.81,24'), { screen: 'a', state: 'default', data: undefined, inset: { top: 51.81, bottom: 24 } });
  for (const u of [null, '', 'myapp://other/sign-in', 'https://example.com/specimo/x']) assert.equal(parseSpecimoUrl(u), null, String(u));
});

test('uiautomator dump → nodes with ids, roles and pixel boxes', () => {
  const nodes = parseUiDump(xml);
  assert.equal(nodes.length, 9);
  assert.equal(nodes[2].text, "Find tonight's gig");
  assert.equal(nodes[8].id, '', 'Android and native layout ids (with a package) are not element ids');
  assert.deepEqual(nodes[3].box, [63, 500, 954, 115]);
  assert.deepEqual(nodes.map(roleOf), [null, null, 'heading', 'textbox', 'button', 'text', null, 'checkbox', 'text'].slice(0, nodes.length));
});

test('snapshot: area of the screen root, dp frames, system UI and empty containers left out', () => {
  const snap = toSnapshot({ nodes: parseUiDump(xml), density: 420, screen: 'sign-in', state: 'default', image: 'sign-in.default.light.android.png' });
  const s = 420 / 160;
  assert.equal(snap.format, 1);
  assert.equal(snap.platform, 'android');
  assert.equal(snap.width, Math.round((1080 / s) * 100) / 100);
  assert.equal(snap.height, Math.round((2209 / s) * 100) / 100);
  assert.deepEqual(snap.crop, [0, 128, 1080, 2209]);
  const byRole = Object.fromEntries(snap.elements.map((e) => [e.label || e.id || e.role, e]));
  assert.equal(byRole["Find tonight's gig"].role, 'heading');
  assert.deepEqual(byRole["Find tonight's gig"].frame, [24, Math.round(((300 - 128) / s) * 100) / 100, Math.round((954 / s) * 100) / 100, 32]);
  assert.equal(byRole['you@example.com'].id, 'field-email');
  assert.equal(byRole['you@example.com'].placeholder, 'you@example.com');
  assert.equal(byRole['you@example.com'].text, null);
  assert.equal(byRole['Sign in'].role, 'button', 'a button without a label is named by the text inside it');
  assert.equal(snap.elements.filter((e) => e.label === 'Sign in').length, 1, 'that text is not a separate element');
  assert.ok(snap.elements.some((e) => e.role === 'checkbox'));
  assert.ok(!snap.elements.some((e) => e.id === 'clock'), 'status bar is outside the screen root');
  assert.equal(snap.elements.length, 4);
});

test('a missing root or an unregistered screen is an error, never an empty snapshot', () => {
  assert.throws(() => toSnapshot({ nodes: parseUiDump('<node class="x" bounds="[0,0][10,10]" />'), density: 420, screen: 's' }), /specimo-screen-root/);
  const missing = '<node resource-id="specimo-screen-root" class="v" bounds="[0,0][10,10]"><node resource-id="specimo-screen-missing" text="Specimo: no screen &quot;s&quot;" class="t" bounds="[0,0][5,5]" /></node>';
  assert.throws(() => toSnapshot({ nodes: parseUiDump(missing), density: 420, screen: 's' }), /no screen "s"/);
});

test('density: override wins over physical', () => {
  assert.equal(parseDensity('Physical density: 420\n'), 420);
  assert.equal(parseDensity('Physical density: 420\nOverride density: 320\n'), 320);
  assert.throws(() => parseDensity('nope'));
});

test('crop and scale to 1×: block average, exact size', () => {
  const src = new PNG({ width: 8, height: 8 });
  for (let i = 0; i < 64; i++) { const x = i % 8; src.data.set(x < 4 ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4); }
  const out = PNG.sync.read(cropAndScale(PNG.sync.write(src), [0, 2, 8, 4], 2));
  assert.equal(out.width, 4);
  assert.equal(out.height, 2);
  assert.deepEqual([...out.data.slice(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...out.data.slice(12, 16)], [0, 0, 255, 255]);
});

test('system bars: insets from dumpsys crop the screen area, and a header (plain View with text) is a heading', () => {
  const insets = parseInsets('InsetsSource id=1 type=statusBars frame=[0,0][1080,136] visible=true\nInsetsSource id=2 type=navigationBars frame=[0,2337][1080,2400] visible=true');
  assert.deepEqual(insets, { top: 136, bottom: 2337 });
  const xml = '<node resource-id="specimo-screen-root" class="android.view.ViewGroup" bounds="[0,0][1080,2400]"><node text="Hi" class="android.view.View" bounds="[63,200][500,280]" /><node class="android.widget.Button" content-desc="Go" clickable="true" bounds="[63,400][1017,515]"><node text="Go" class="android.widget.TextView" bounds="[500,430][580,480]" /></node></node>';
  const snap = toSnapshot({ nodes: parseUiDump(xml), density: 420, insets, screen: 's' });
  assert.deepEqual(snap.crop, [0, 136, 1080, 2201]);
  assert.equal(snap.elements.find((e) => e.label === 'Hi').role, 'heading');
  assert.equal(snap.elements.find((e) => e.label === 'Hi').frame[1], Math.round(((200 - 136) / (420 / 160)) * 100) / 100);
  assert.deepEqual(snap.elements.map((e) => e.role), ['heading', 'button'], 'the button\'s own label covers its inner text');
});

test('real dump: React Native 0.88 sign-in screen on a Pixel 7 (Android 14)', () => {
  const nodes = parseUiDump(fs.readFileSync(new URL('./fixtures-rn-sign-in.xml', import.meta.url), 'utf8'));
  const insets = parseInsets(fs.readFileSync(new URL('./fixtures-rn-insets.txt', import.meta.url), 'utf8'));
  const snap = toSnapshot({ nodes, density: 420, insets, screen: 'sign-in' });
  assert.equal(snap.width, 411.43);
  assert.equal(snap.height, 838.48);
  const roles = snap.elements.map((e) => `${e.role ?? '-'}:${e.label || e.id}`);
  assert.ok(roles.includes('heading:Find tonight’s gig'), roles.join(', '));
  assert.ok(roles.includes('button:Sign in'));
  assert.ok(roles.includes('button:Create an account'));
  assert.ok(roles.includes('checkbox:Keep me signed in') || roles.some((r) => r.startsWith('checkbox:')));
  assert.equal(snap.elements.filter((e) => e.textbox).length, 0);
  assert.equal(snap.elements.filter((e) => e.role === 'textbox').length, 2);
  assert.ok(snap.elements.every((e) => !['content', 'action_bar_root'].includes(e.id)), 'no Android framework ids');
  assert.equal(new Set(snap.elements.filter((e) => e.label === 'Sign in').map((e) => e.role)).size, 1, 'button text folded into the button');
});
