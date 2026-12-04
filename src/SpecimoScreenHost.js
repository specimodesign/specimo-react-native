/**
 * Shows one Specimo screen instead of the app when asked to (DSGN-239), so a capture can read it exactly as designed.
 * Two ways in:
 *   - a deep link `<scheme>://specimo/<screen>?state=<state>&data=<variant>` (Android and iOS), used by `specimo-rn capture`;
 *   - the launch arguments `-specimoScreen <screen> -specimoState <state>` (iOS), used by the XCUITest `SpecimoSnapshot`.
 * The screen renders inside a view with testID "specimo-screen-root", the same root the iOS helper looks for.
 * When the deep link carries a capture nonce (`n=`), the host also prints the screen's measured tree to the device log
 * (DSGN-317, see reporter.js), so imports use the values the code set. On iOS, where the capture is a UI test, the
 * tree is shown to it as the values of invisible accessibility elements (see tree-log.js).
 * Plain JS (no JSX) so it works without a build step. Only active when `enabled` (default: __DEV__).
 */
import React, { useEffect, useState } from 'react';
import { Linking, Platform, Settings, StatusBar, StyleSheet, Text, View } from 'react-native';
import { parseSpecimoUrl } from './url.js';
import { readTree, reportTree } from './reporter.js';
import { encodeTreeChunks, treeChunkViews } from './tree-log.js';

export { parseSpecimoUrl };

const ROOT_ID = 'specimo-screen-root';

function fromLaunchArgs() {
  if (Platform.OS !== 'ios' || !Settings || typeof Settings.get !== 'function') return null;
  const screen = Settings.get('specimoScreen');
  if (!screen) return null;
  const locale = Settings.get('specimoLocale');
  return { screen: String(screen), state: String(Settings.get('specimoState') || 'default'), data: undefined, ...(locale ? { locale: String(locale) } : {}) };
}

/**
 * The screen sits below the system bars, like the design (which has none): pass `insets` from react-native-safe-area-context
 * (`useSafeAreaInsets()`) if you use it; otherwise the Android status bar height is used.
 * @param {{ screens: Record<string, (p: { state: string, data?: string, locale?: string }) => React.ReactNode>, children?: React.ReactNode, enabled?: boolean, insets?: { top?: number, bottom?: number } }} props
 */
export function SpecimoScreenHost({ screens, children = null, enabled = typeof __DEV__ !== 'undefined' ? __DEV__ : false, insets }) {
  const [target, setTarget] = useState(() => (enabled ? fromLaunchArgs() : null));
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    Linking.getInitialURL()
      .then((u) => {
        const t = parseSpecimoUrl(u);
        if (live && t) setTarget(t);
      })
      .catch(() => undefined);
    const sub = Linking.addEventListener('url', ({ url }) => {
      const t = parseSpecimoUrl(url);
      if (t) setTarget(t);
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, [enabled]);
  // DSGN-317: when a capture asks (the deep link carries a nonce), print the screen's measured tree to the device
  // log: once after layout, and again as late content settles. The capture uses the latest complete report.
  const nonce = target?.nonce;
  const shown = target ? `${target.screen}:${target.state}` : null;
  useEffect(() => {
    if (!enabled || !nonce) return undefined;
    let report = 0;
    const send = () => reportTree({ nonce, report: ++report, flatten: StyleSheet.flatten });
    const timers = [150, 1000, 3000].map((ms) => setTimeout(send, ms));
    return () => timers.forEach(clearTimeout);
  }, [enabled, nonce, shown]);
  // iOS, launched by the XCUITest helper (launch arguments, no nonce): the tree goes out as accessibility values.
  const viaAccessibility = enabled && Platform.OS === 'ios' && !!target && !nonce;
  const [chunks, setChunks] = useState(undefined);
  useEffect(() => {
    if (!viaAccessibility) return undefined;
    setChunks(undefined);
    const publish = (last) => () => {
      const tree = readTree({ flatten: StyleSheet.flatten });
      if (tree) setChunks(encodeTreeChunks(tree));
      else if (last) setChunks(null);
    };
    const timers = [[150, false], [1000, false], [3000, true]].map(([ms, last]) => setTimeout(publish(last), ms));
    return () => timers.forEach(clearTimeout);
  }, [viaAccessibility, shown]);
  if (!target) return children;
  const render = screens[target.screen];
  const content = render
    ? render({ state: target.state, data: target.data, locale: target.locale })
    : React.createElement(Text, { testID: 'specimo-screen-missing' }, `Specimo: no screen "${target.screen}" registered in SpecimoScreenHost`);
  // Order: insets the app passes (safe-area-context), the bars the capture measured (deep link), the status bar height.
  const top = insets?.top ?? target.inset?.top ?? (Platform.OS === 'android' ? StatusBar.currentHeight ?? 0 : 0);
  const bottom = insets?.bottom ?? target.inset?.bottom ?? 0;
  return React.createElement(
    View,
    { key: `${target.screen}:${target.state}`, style: { flex: 1, paddingTop: top, paddingBottom: bottom } },
    React.createElement(View, { testID: ROOT_ID, collapsable: false, style: { flex: 1 } }, content),
    ...(viaAccessibility && chunks !== undefined ? treeChunkViews(chunks).map((props) => React.createElement(View, props)) : []),
  );
}
