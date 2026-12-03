#!/usr/bin/env node
/**
 * specimo-rn capture (DSGN-239/240): open each Specimo screen in a React Native app on an Android emulator or device
 * (through SpecimoScreenHost's deep link), read the accessibility tree and a screenshot, and write snapshots for
 * `specimo check --native android`. iOS is captured by the XCUITest helper (SpecimoSnapshot), see the README.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { parseUiDump, toSnapshot, parseDensity, parseInsets, ROOT_ID } from '../src/android.mjs';
import { cropAndScale } from '../src/image.mjs';
import { parseTreeLog } from '../src/tree-log.js';
import { randomBytes } from 'node:crypto';

const HELP = `Usage: specimo-rn capture --scheme <scheme> --screen <key>[:<state>] [--screen …] [options]

Opens each screen with <scheme>://specimo/<key>?state=<state> and writes <out>/<key>.<state>.<theme>.android.specimo.json + .png.

Options:
  --platform android     Only android here; iOS uses the XCUITest SpecimoSnapshot helper (README)
  --scheme <scheme>      Your app's deep link scheme (required)
  --package <id>         Android application id, to open the link in your app only (recommended)
  --screen <key[:state]> Screen to capture, repeatable (state defaults to "default")
  --theme light|dark     Switch the emulator's dark mode before capturing (default light)
  --locale <tag>         Pass a locale (e.g. fr) to SpecimoScreenHost, which hands it to your screens; the check compares
                         with the design in that locale
  --data <variant>       Mock data variant passed to the screen (typical, empty, …)
  --out <dir>            Where to write snapshots (default specimo-snapshots)
  --serial <id>          adb device serial when several are connected
  --timeout <ms>         Wait for each screen to appear and settle (default 20000)
  --keep-animations      Don't turn the device's animations off
  --no-tree              Don't collect the measured tree the app reports (snapshots are then estimated from frames
                         when imported). Without it, the device log is cleared before each screen
`;

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    platform: { type: 'string', default: 'android' }, scheme: { type: 'string' }, package: { type: 'string' }, screen: { type: 'string', multiple: true },
    theme: { type: 'string', default: 'light' }, locale: { type: 'string' }, data: { type: 'string' }, out: { type: 'string', default: 'specimo-snapshots' }, serial: { type: 'string' },
    timeout: { type: 'string', default: '20000' }, 'keep-animations': { type: 'boolean' }, 'no-tree': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  },
});
const die = (m) => { console.error(`specimo-rn: ${m}`); process.exit(2); };
if (o.help || positionals[0] !== 'capture') { console.log(HELP); process.exit(o.help ? 0 : 2); }
if (o.platform !== 'android') die('iOS screens are captured by the XCUITest helper SpecimoSnapshot (see README); --platform takes android');
if (!o.scheme || !/^[a-z][\w+.-]*$/i.test(o.scheme)) die('--scheme is required (your app\'s deep link scheme, e.g. myapp)');
if (!o.screen?.length) die('give at least one --screen <key>[:<state>]');
if (!['light', 'dark'].includes(o.theme)) die('--theme takes light or dark');

const adbArgs = o.serial ? ['-s', o.serial] : [];
const adb = (args, opts = {}) => execFileSync('adb', [...adbArgs, ...args], { maxBuffer: 64 << 20, ...opts });
const sh = (cmd) => adb(['shell', cmd]).toString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function dumpUntilSettled(timeout) {
  const t0 = Date.now();
  let last = '';
  let lastErr = '';
  while (Date.now() - t0 < timeout) {
    try {
      sh('uiautomator dump /sdcard/specimo-window.xml >/dev/null');
      const xml = adb(['exec-out', 'cat', '/sdcard/specimo-window.xml']).toString();
      if (xml.includes(`resource-id="${ROOT_ID}"`) || xml.includes(`:id/${ROOT_ID}"`)) {
        if (xml === last) return xml; // unchanged across two dumps: settled
        last = xml;
      } else if (xml.includes('specimo-screen-missing')) return xml;
    } catch (e) {
      lastErr = e.message.split('\n')[0];
    }
    await sleep(400);
  }
  throw new Error(last ? 'the screen kept changing' : `no view with testID "${ROOT_ID}" appeared${lastErr ? ` (${lastErr})` : ''}`);
}

/** The measured tree the app printed for this capture: the screen has settled, so wait briefly for its latest report. */
async function readTree(nonce) {
  const t0 = Date.now();
  let tree = null;
  while (Date.now() - t0 < 4000) {
    try { tree = parseTreeLog(adb(['logcat', '-d', '-s', 'ReactNativeJS:V']).toString(), nonce) ?? tree; } catch {}
    if (tree && Date.now() - t0 > 1500) break; // give the app's later report a chance to replace an early one
    await sleep(500);
  }
  return tree;
}

try {
  adb(['get-state']);
} catch {
  die('no Android device or emulator found by adb (start an emulator, or pass --serial)');
}
fs.mkdirSync(o.out, { recursive: true });
if (!o['keep-animations']) for (const k of ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale']) sh(`settings put global ${k} 0`);
sh(`cmd uimode night ${o.theme === 'dark' ? 'yes' : 'no'}`);
const density = parseDensity(sh('wm density'));
const insets = parseInsets(sh('dumpsys window'));
const [displayH] = [Number(/Physical size: \d+x(\d+)/.exec(sh('wm size'))?.[1] ?? 0)];
const dp = (px) => Math.round((px / (density / 160)) * 100) / 100;
const insetParam = `${dp(insets.top)},${Number.isFinite(insets.bottom) && displayH ? dp(displayH - insets.bottom) : 0}`;
let failed = 0;
for (const spec of o.screen) {
  const [screen, state = 'default'] = spec.split(':');
  // DSGN-317: a nonce per capture, so the tree the app prints is matched to this screen and never to an earlier one.
  const nonce = o['no-tree'] ? null : randomBytes(4).toString('hex');
  const url = `${o.scheme}://specimo/${encodeURIComponent(screen)}?state=${encodeURIComponent(state)}${o.data ? `&data=${encodeURIComponent(o.data)}` : ''}${o.locale ? `&locale=${encodeURIComponent(o.locale)}` : ''}&inset=${insetParam}${nonce ? `&n=${nonce}` : ''}`;
  try {
    if (nonce) { try { adb(['logcat', '-c']); } catch {} }
    adb(['shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`, ...(o.package ? [o.package] : [])]);
    const xml = await dumpUntilSettled(Number(o.timeout));
    const base = `${screen}.${state}.${o.theme}${o.locale ? `.${o.locale}` : ''}.android`;
    const tree = nonce ? await readTree(nonce) : null;
    const snap = { ...toSnapshot({ nodes: parseUiDump(xml), density, insets, screen, state, theme: o.theme, image: `${base}.png`, ...(tree ? { tree } : {}) }), ...(o.locale ? { locale: o.locale } : {}) };
    const png = cropAndScale(adb(['exec-out', 'screencap', '-p']), snap.crop, snap.scale);
    fs.writeFileSync(path.join(o.out, `${base}.png`), png);
    fs.writeFileSync(path.join(o.out, `${base}.specimo.json`), JSON.stringify(snap, null, 2));
    console.log(`✓ ${screen} (${state}, ${o.theme}): ${snap.elements.length} elements, ${snap.width}×${snap.height} dp${tree ? ', measured tree' : ''}`);
    if (nonce && !tree) console.log(`  ${screen}: no measured tree from the app (the snapshot will be estimated from frames when imported). It needs @specimo/react-native's SpecimoScreenHost in a dev build, or installReporterHook().`);
  } catch (e) {
    failed++;
    console.error(`✗ ${screen} (${state}): ${e.message.split('\n')[0]}`);
  }
}
console.log(`Snapshots in ${o.out}. Next: npx @specimo/check --native android --snapshots ${o.out}`);
process.exit(failed ? 1 : 0);
