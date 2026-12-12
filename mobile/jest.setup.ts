// What the screens' tests need from the native side, as nothing: the tests run on Node.
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("react-native-keyboard-controller", () => require("react-native-keyboard-controller/jest"));
jest.mock("expo-local-authentication", () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 0),
  supportedAuthenticationTypesAsync: jest.fn(async () => []),
  authenticateAsync: jest.fn(async () => ({ success: false, error: "not_available" })),
}));
// No Liquid Glass on Node: the screens draw their solid look, and a test that wants glass turns it on.
jest.mock("expo-glass-effect", () => {
  const { View } = require("react-native");
  return { GlassView: View, GlassContainer: View, isLiquidGlassAvailable: jest.fn(() => false), isGlassEffectAPIAvailable: jest.fn(() => false) };
});
// No microphone on Node: there is no recognizer unless a test says so, and it can be made to "hear" with __emit.
jest.mock("expo-speech-recognition", () => {
  const { useEffect, useRef } = require("react");
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  return {
    ExpoSpeechRecognitionModule: {
      isRecognitionAvailable: jest.fn(() => false),
      requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
      getSupportedLocales: jest.fn(async () => ({ locales: [], installedLocales: [] })),
      start: jest.fn(),
      stop: jest.fn(),
      abort: jest.fn(),
    },
    useSpeechRecognitionEvent: (name: string, fn: (e: unknown) => void) => {
      const latest = useRef(fn);
      latest.current = fn;
      useEffect(() => {
        const on = (e: unknown) => latest.current(e);
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name)!.add(on);
        return () => void listeners.get(name)!.delete(on);
      }, [name]);
    },
    __emit: (name: string, e: unknown) => listeners.get(name)?.forEach((on) => on(e)),
  };
});
// No photo library or camera on Node: a test says what the picker gives back, and what shrinking a picture makes.
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true, assets: null })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: null })),
}));
jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg", PNG: "png" },
  ImageManipulator: {
    manipulate: jest.fn(() => ({
      resize: jest.fn(),
      renderAsync: jest.fn(async () => ({ saveAsync: jest.fn(async () => ({ uri: "file:///small.jpg", width: 10, height: 10, base64: "/9j/4AAQ" })) })),
    })),
  },
}));
jest.mock("expo-clipboard", () => ({ getStringAsync: jest.fn(async () => ""), setStringAsync: jest.fn(async () => true) }));
jest.mock("expo-haptics", () => ({
  notificationAsync: jest.fn(async () => {}),
  impactAsync: jest.fn(async () => {}),
  selectionAsync: jest.fn(async () => {}),
  NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
}));

// No sheets on Node: a sheet is its content, there at once; put away, it says so as the native one does (onDidDismiss), after a
// tick, as the native one does after its animation.
jest.mock("@lodev09/react-native-true-sheet", () => {
  const React = require("react");
  const { View } = require("react-native");
  class TrueSheet extends React.Component<{ children?: unknown; onDidDismiss?: () => void }> {
    static dismissAll = jest.fn(async () => {});
    gone = false;
    dismiss = jest.fn(async () => {
      if (this.gone) return;
      this.gone = true;
      await Promise.resolve();
      this.props.onDidDismiss?.();
    });
    present = jest.fn(async () => {});
    resize = jest.fn(async () => {});
    // Its props stay on what it draws, for a test to read what the sheet was asked to be.
    render() {
      const { children, ...props } = this.props;
      return React.createElement(View, { ...props, testID: "true-sheet" }, children);
    }
  }
  return { TrueSheet };
});

// No screen to take a picture of on Node: a marked-up picture comes back as a file at once.
jest.mock("react-native-view-shot", () => ({ captureRef: jest.fn(async () => "file:///marked.jpg") }));
// No voice on Node: speech finishes at once.
jest.mock("expo-speech", () => ({
  speak: jest.fn((_text: string, o?: { onDone?: () => void }) => o?.onDone?.()),
  stop: jest.fn(),
  isSpeakingAsync: jest.fn(async () => false),
}));

// An animation that never ends (the working bar) would keep a render from ever settling.
try {
  const { Animated } = require("react-native");
  jest.spyOn(Animated, "loop").mockImplementation(() => ({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() }));
} catch {
  // The integration tests run on plain Node, with no React Native.
}

// Where Step by step chats were read is held for the app's life: each test starts with none.
beforeEach(() => require("./src/view/stepPlace").forgetPlaces());
// Each chat's pictures attached and not sent are held for the app's run: one test's are not the next one's.
beforeEach(() => require("./src/ui/useAttachments").resetKeptAttachments());

// No SwiftUI on Node: a menu is its label and its items, there at once; an item is a "menuitem" a test can press, ticked when
// it shows a checkmark. The modifiers are plain records, so a menu's accessibility label and an item's being off can be read.
jest.mock("@expo/ui/swift-ui/modifiers", () => new Proxy({}, { get: (_t, name) => (typeof name === "string" && name !== "__esModule" ? (value: unknown) => ({ $type: name, value }) : undefined) }));
jest.mock("@expo/ui/swift-ui", () => {
  const React = require("react");
  const { Pressable, Text, View } = require("react-native");
  type MockMod = { $type: string; value: unknown };
  const mod = (mods: MockMod[] | undefined, name: string) => mods?.find((m) => m?.$type === name)?.value;
  const box = ({ children }: { children?: unknown }) => React.createElement(View, null, children);
  return {
    Host: ({ children, style }: { children?: unknown; style?: unknown }) => React.createElement(View, { style }, children),
    HStack: box,
    VStack: box,
    // A section shows its title, as iOS's menus do over a group.
    Section: ({ title, children }: { title?: string; children?: unknown }) => React.createElement(View, null, title ? React.createElement(Text, null, title) : null, children),
    Spacer: () => null,
    // The held-message menu: its items are only in the native menu, so the tests see the message alone.
    ContextMenu: Object.assign(({ children }: { children?: unknown }) => React.createElement(View, null, children), { Items: () => null, Trigger: ({ children }: { children?: unknown }) => React.createElement(View, null, children) }),
    RNHostView: ({ children }: { children?: unknown }) => React.createElement(View, null, children),
    Image: () => null,
    Text: ({ children }: { children?: unknown }) => React.createElement(Text, null, children),
    // A segmented picker: a tablist of its options (each a Text with a tag), the chosen one selected; pressing one picks it.
    Picker: ({ selection, onSelectionChange, children, modifiers }: { selection?: unknown; onSelectionChange?: (v: unknown) => void; children?: unknown; modifiers?: MockMod[] }) => {
      const off = !!mod(modifiers, "disabled");
      const options = React.Children.toArray(children) as { props: { children?: unknown; modifiers?: MockMod[] } }[];
      return React.createElement(
        View,
        { accessibilityRole: "tablist", accessibilityLabel: mod(modifiers, "accessibilityLabel") },
        options.map((o) => {
          const value = mod(o.props.modifiers, "tag");
          const name = String(o.props.children);
          return React.createElement(Pressable, { key: String(value), accessibilityRole: "tab", accessibilityLabel: name, accessibilityState: { selected: value === selection, disabled: off }, disabled: off, onPress: () => onSelectionChange?.(value) }, React.createElement(Text, null, name));
        }),
      );
    },
    Menu: ({ label, children, modifiers }: { label: unknown; children?: unknown; modifiers?: MockMod[] }) =>
      React.createElement(View, { accessible: true, accessibilityRole: "menu", accessibilityLabel: mod(modifiers, "accessibilityLabel") ?? (typeof label === "string" ? label : undefined), accessibilityState: { disabled: !!mod(modifiers, "disabled") } }, typeof label === "string" ? null : label, children),
    // A slider: "adjustable", its step as its value; a "valueChange" event moves it (as VoiceOver does, with no drag).
    Slider: ({ value, max, onValueChange, modifiers }: { value?: number; max?: number; onValueChange?: (v: number) => void; modifiers?: MockMod[] }) =>
      React.createElement(View, { accessible: true, accessibilityRole: "adjustable", accessibilityLabel: mod(modifiers, "accessibilityLabel"), accessibilityValue: { now: value, min: 0, max }, accessibilityState: { disabled: !!mod(modifiers, "disabled") }, onValueChange }),
    Button: ({ label, onPress, systemImage, modifiers }: { label?: string; onPress?: () => void; systemImage?: string; modifiers?: MockMod[] }) => {
      const disabled = !!mod(modifiers, "disabled");
      return React.createElement(Pressable, { accessibilityRole: "menuitem", accessibilityLabel: label, accessibilityState: { checked: systemImage === "checkmark", disabled }, disabled, onPress }, React.createElement(Text, null, label));
    },
  };
});

// The tests were written against the palettes that follow the iPhone (Daylight, or Night): each starts there, not on Saffron &
// Ink (the app's own default since the facelift), which its own tests choose by name.
beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("./src/ui/theme").setThemeChoice("system");
});

// The same for Claude's questions: the tests were written against their rows; tiles (the default) are chosen by name.
beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("./src/questionLayout").resetQuestionLayout("rows");
});
