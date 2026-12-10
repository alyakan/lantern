import type { ComponentType } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { requireNativeViewManager, requireOptionalNativeModule } from "expo-modules-core";
import type { TextParagraph } from "../../src/view/nativeText";

/** What the native view (iOS only) takes, see ios/LanternTextModule.swift. */
export interface LanternTextProps {
  paragraphs: TextParagraph[];
  /** The colour of a link's words. */
  linkColor?: string;
  /** The selection's menu offers Quote (`onQuote`). */
  quotable?: boolean;
  style?: StyleProp<ViewStyle>;
  /** How tall the words are at the view's width: its height is set from it. */
  onHeight?: (e: { nativeEvent: { height: number } }) => void;
  onLink?: (e: { nativeEvent: { url: string } }) => void;
  onQuote?: (e: { nativeEvent: { text: string } }) => void;
}

/** Null where there is no such view: Android, tests, and a build made before it was added (then the words are drawn in React). */
export const LanternText: ComponentType<LanternTextProps> | null = requireOptionalNativeModule("LanternText") ? requireNativeViewManager<LanternTextProps>("LanternText") : null;
