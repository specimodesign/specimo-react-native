// DSGN-317: the measured tree travels from the app to the capture through the device log, in numbered chunks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { encodeTreeLog, parseTreeLog } from '../src/tree-log.js';
import { parseSpecimoUrl } from '../src/url.js';
import { parseUiDump, toSnapshot } from '../src/android.mjs';

const big = { type: 'view', children: Array.from({ length: 120 }, (_, i) => ({ type: 'text', text: `Wiersz ${i} — zażółć gęślą jaźń “quoted” 40 zł`, font: { size: 15, color: '#1B1B1F' } })) };
const prefix = (line, i) => `12-03 21:00:0${i % 10}.000  1234  1260 I ReactNativeJS: ${line}`;
const noise = '12-03 21:00:00.100  1234  1260 I ReactNativeJS: Running "main" with {"rootTag":11}';
const asLog = (lines) => lines.flatMap((l, i) => [prefix(l, i), noise]).join('\n');

test('a large tree survives the trip: chunked, prefixed by logcat, mixed with other lines', () => {
  const lines = encodeTreeLog(big, 'a1b2c3d4', 1);
  assert.ok(JSON.stringify(big).length > 10_000 && lines.length > 3);
  assert.ok(lines.every((l) => l.length <= 3100 && /^SPECIMO_TREE a1b2c3d4 1 \d+\/\d+ \S+$/.test(l)));
  assert.deepEqual(parseTreeLog(asLog(lines), 'a1b2c3d4'), big);
});

test('a lost chunk, or only another capture in the log, gives no tree — never a partial or stale one', () => {
  const lines = encodeTreeLog(big, 'a1b2c3d4', 1);
  assert.equal(parseTreeLog(asLog(lines.filter((_, i) => i !== 2)), 'a1b2c3d4'), null);
  assert.equal(parseTreeLog(asLog(lines), 'ffffffff'), null);
  assert.equal(parseTreeLog('', 'a1b2c3d4'), null);
  assert.equal(parseTreeLog(asLog(lines).replace(/SPECIMO_TREE a1b2c3d4 1 1\/(\d+) \S{20}/, 'SPECIMO_TREE a1b2c3d4 1 1/$1 %7Bbroken'), 'a1b2c3d4'), null);
  const other = encodeTreeLog({ type: 'view' }, 'ffffffff', 1);
  assert.deepEqual(parseTreeLog(asLog([...other, ...lines]), 'a1b2c3d4'), big);
});

test('the app reports again as the screen settles: the latest complete report wins', () => {
  const early = encodeTreeLog({ type: 'view' }, 'a1b2c3d4', 1);
  const late = encodeTreeLog(big, 'a1b2c3d4', 2);
  assert.deepEqual(parseTreeLog(asLog([...early, ...late]), 'a1b2c3d4'), big);
  assert.deepEqual(parseTreeLog(asLog([...early, ...late.slice(0, -1)]), 'a1b2c3d4'), { type: 'view' }, 'an incomplete later report falls back to the complete earlier one');
});

test('the deep link carries a capture nonce', () => {
  assert.equal(parseSpecimoUrl('app://specimo/cart?state=empty&n=a1b2c3d4').nonce, 'a1b2c3d4');
  assert.ok(!('nonce' in parseSpecimoUrl('app://specimo/cart?n=zz')));
  assert.ok(!('nonce' in parseSpecimoUrl('app://specimo/cart')));
});

test('a snapshot with a tree is format 2; without one it stays format 1', () => {
  const nodes = parseUiDump(fs.readFileSync(new URL('./fixtures-rn-sign-in.xml', import.meta.url), 'utf8'));
  const base = { nodes, density: 420, screen: 'sign-in', state: 'default', image: 'x.png' };
  assert.equal(toSnapshot(base).format, 1);
  assert.ok(!('tree' in toSnapshot(base)));
  const snap = toSnapshot({ ...base, tree: { type: 'view' } });
  assert.equal(snap.format, 2);
  assert.deepEqual(snap.tree, { type: 'view' });
  assert.ok(snap.elements.length > 0, 'the elements shipped parity reads are still there');
});

test('reportTree: the app prints the tree of the mounted screen; without a hook or a screen it prints nothing', async () => {
  const { reportTree } = await import('../src/reporter.js');
  const lines = [];
  delete globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  assert.equal(reportTree({ nonce: 'a1b2c3d4', report: 1, log: (l) => lines.push(l) }), false);
  const fiber = { type: 'RCTView', memoizedProps: { testID: 'specimo-screen-root' }, sibling: null, child: { type: 'RCTText', memoizedProps: {}, sibling: null, child: { tag: 6, type: null, memoizedProps: 'Hello', child: null, sibling: null } } };
  globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { renderers: new Map([[1, {}]]), getFiberRoots: () => new Set([{ current: { type: null, memoizedProps: {}, sibling: null, child: null } }, { current: fiber }]) };
  assert.equal(reportTree({ nonce: 'a1b2c3d4', report: 2, log: (l) => lines.push(l) }), true);
  assert.deepEqual(parseTreeLog(lines.join('\n'), 'a1b2c3d4'), { type: 'text', text: 'Hello' });
  assert.match(lines[0], /^SPECIMO_TREE a1b2c3d4 2 1\/1 /);
  delete globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;
});
