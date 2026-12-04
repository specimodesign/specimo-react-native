# Specimo shipped parity for React Native

Compares the screens your React Native app renders with the approved designs in Specimo. Two parts:

- **`SpecimoScreenHost`** (in your app, development or test builds): shows one screen, in one state, when asked through a
  deep link `<scheme>://specimo/<screen>?state=<state>` (Android, iOS) or the launch arguments
  `-specimoScreen <screen> -specimoState <state>` (iOS UI tests).
- **`specimo-rn capture`** (on your machine or in CI): opens each screen on an Android emulator, reads the
  accessibility tree (`uiautomator dump`) and a screenshot, and writes snapshots for
  `specimo check --native android`. No test code is needed in the app.

On iOS, screens are captured by the XCUITest helper `SpecimoSnapshot` from the Specimo Swift package (section 3).

## Install

```bash
npm install --save-dev @specimo/react-native
```

Needs React Native 0.72 or later and Node.js 20 or later for `specimo-rn`.

## 1. Show screens on request

```tsx
import { SpecimoScreenHost } from '@specimo/react-native';
import SignIn from './screens/SignIn';
import Cart from './screens/Cart';

export default function App() {
  return (
    <SpecimoScreenHost
      enabled={__DEV__ || process.env.SPECIMO_CAPTURE === '1'}
      screens={{
        'sign-in': () => <SignIn />,
        cart: ({ state }) => <Cart items={state === 'empty' ? [] : fixtureItems} />,
      }}>
      <AppNavigator />
    </SpecimoScreenHost>
  );
}
```

- Screen keys are the keys in Specimo. `state` is the design state (`default`, `empty`, `error`…).
- Register a deep link scheme for your app (Android: an `intent-filter` with `<data android:scheme="myapp" />`).
- The screen is shown below the system bars, like the design. If you use react-native-safe-area-context, pass
  `insets={useSafeAreaInsets()}`; otherwise the capture tells the host how tall the bars are.
- Give important views a `testID` with the design's id. Specimo's React Native export already does
  (`specimo screen <key> --target react-native`). React Native exposes `testID` as the accessibility identifier
  (iOS) and resource-id (Android), so elements pair by id.

## Tell Specimo which component this is

When a view is one of your design-system components, say so in its `testID`. Imports then place a real component
instance (with its variant) and not loose markup, and shipped-parity checks know which component to compare with.

```jsx
import { specimoId } from '@specimo/react-native';

<Pressable testID={specimoId('button', 'primary', 'submit')} />   // "submit@button:primary"
<Card testID={specimoId('card')} />                                // "@card"
```

The id is `id@component:variant`; the variant and the id are optional. Keys are the component and variant keys in
Specimo: lowercase letters, digits and dashes (anything else throws). Your component must forward `testID` to a
native view. Changing a `testID` can break your own tests that look the view up by it, so pass the id they use as the
third argument and match on the part before `@`, or use the file below.

If you would rather not touch the app's ids, map the ids it already has in `specimo.components.json` at the root of
the repo. The CLI reads it on every import:

```json
{ "version": 1, "ids": { "login-submit": "button:primary", "*-card": "card" } }
```

An exact id wins over a pattern, and the longer pattern over the shorter. The same file can say where each component
lives in code (`"code"`), which `specimo import mappings` proposes for review. See
[Import](https://specimo.design/docs/import).

## 2. Capture on Android

Build and install the app (a release build with the host enabled needs no Metro), start an emulator, then:

```bash
npx specimo-rn capture --scheme myapp --package com.myapp --screen sign-in --screen cart:empty
npx @specimo/check --native android --snapshots specimo-snapshots
```

`--theme dark` switches the emulator to dark mode first. Animations are turned off unless `--keep-animations`.
Each screen takes about 5 seconds to capture.

### Measured values (Android)

While it shows a Specimo screen, `SpecimoScreenHost` also reads that screen from React's own tree and prints it to the
device log; `specimo-rn capture` collects it and writes it into the snapshot (`"format": 2`, `"tree"`). The tree holds
what your code set: flex layout, padding and gaps, colours, radii, borders, fonts, and each component's name and
props. `specimo import screens --native android` then builds the screen from those values, not from an estimate made
from frames and a screenshot, and prints how much was measured:

```text
measured in the app: 42 of 48 elements · estimated: style 3, font 2
```

- **Dev builds:** nothing to set up; React's devtools hook is already there.
- **Other builds** (a release build with the host enabled): call `installReporterHook()` from
  `@specimo/react-native` before anything renders, at the top of your entry file.
- The reporter only reads, runs only while a Specimo screen is shown for a capture, and sends nothing over the network.
  What it prints to the device log is the screen itself: its text, styles, and the string, number and boolean props of
  your components. Use mock data on screens you capture, as for any snapshot.
- `specimo-rn capture` clears the device log before each screen, so it reads only that capture's lines.
- `--no-tree` turns it off. If the app reports no tree, the capture says so and the snapshot works as before.
- Component names let you map your components without touching ids: in `specimo.components.json`,
  `"types": { "PrimaryButton": { "component": "button", "variantProp": "variant", "defaultVariant": "primary" } }`.
- On the new architecture the reporter also reads each view's frame. That gives real line heights for text that sets
  none, the inset a native safe-area view adds, and the place to cut icons and photos from the screenshot (a
  full-screen background photo therefore includes what is drawn over it).
- Fonts are not uploaded yet: text falls back to the system font, with the weight taken from the font's name
  (`Geist_700Bold` → 700) when the style sets none.
- Styles this format has no place for yet (`transform`, percentage sizes…) are listed by name in the import output,
  never dropped silently.
- On iOS the tree goes to the `SpecimoSnapshot` UI test as accessibility values of a few invisible elements (Swift
  package 0.4.0 or later). It needs a debug build: a release bundle carries no component names, and the host is only
  active in `__DEV__` unless you pass `enabled`.

## 3. Capture on iOS

iOS uses the XCUITest helper `SpecimoSnapshot` from the Specimo Swift package. You don't need to touch the Xcode
project React Native generated: a small separate UI test project drives the installed app by its bundle id.

```swift
import XCTest
import SpecimoSnapshot

final class ParityUITests: XCTestCase {
  func testScreens() throws {
    let app = XCUIApplication(bundleIdentifier: "com.myapp")
    try SpecimoSnapshot.capture(app, screen: "sign-in")
    try SpecimoSnapshot.capture(app, screen: "cart", state: "empty")
  }
}
```

```bash
xcodebuild -workspace ios/MyApp.xcworkspace -scheme MyApp -configuration Release -sdk iphonesimulator -derivedDataPath build
xcrun simctl install <simulator-id> build/Build/Products/Release-iphonesimulator/MyApp.app
TEST_RUNNER_SPECIMO_SNAPSHOTS_DIR=$PWD/specimo-snapshots xcodebuild test -project ParityUITests.xcodeproj -scheme ParityUITests -destination 'id=<simulator-id>'
npx @specimo/check --native ios --snapshots specimo-snapshots
```

On iOS the host reads the `-specimoScreen` / `-specimoState` launch arguments. Pass `insets={useSafeAreaInsets()}`
from react-native-safe-area-context so the screen starts below the status bar. Each screen takes about 5 seconds.

## What is compared

Elements present or missing (by id, otherwise by text and role), labels and text, control sizes for elements with
ids, and button colours from the screenshot. The pixel diff is attached as evidence; it counts as a finding only if
you set `checks.parity.nativeMaxDiffRatio`.

Known limits: one device size per run; on Android headings are recognised from React Native's `header` role (a plain
`android.view.View` with text), on iOS they compare as text; design-system components mapped to your own React Native components only carry an id
if they forward `testID`.
