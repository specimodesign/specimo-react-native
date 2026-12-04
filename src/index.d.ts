import type { ReactNode } from 'react';
export interface SpecimoScreenProps { state: string; data?: string }
export interface SpecimoScreenHostProps {
  /** Screen key (as in Specimo) → what to render for it. */
  screens: Record<string, (props: SpecimoScreenProps) => ReactNode>;
  /** The normal app, shown when no Specimo screen is requested. */
  children?: ReactNode;
  /** Default: __DEV__. Pass true in a build you capture without a dev server. */
  enabled?: boolean;
  /** System bar insets (e.g. useSafeAreaInsets()); default: the Android status bar height. */
  insets?: { top?: number; bottom?: number };
}
export declare function SpecimoScreenHost(props: SpecimoScreenHostProps): ReactNode;
export declare function parseSpecimoUrl(url: string | null | undefined): { screen: string; state: string; data?: string } | null;
/** The id that tells Specimo which component (and variant) an element is: `testID={specimoId('button', 'primary')}`. */
export declare function specimoId(component: string, variant?: string | null, id?: string | null): string;
/** A node of Specimo's measured tree (snapshot format 2). */
export interface SpecimoTreeNode { type: 'view' | 'text' | 'image' | 'input' | 'button' | 'scroll'; id?: string; text?: string; label?: string; component?: { name: string; props: Record<string, string | number | boolean> }; layout?: Record<string, unknown>; style?: Record<string, unknown>; font?: Record<string, unknown>; size?: Record<string, unknown>; margin?: number[]; untranslated?: Record<string, number>; children?: SpecimoTreeNode[] }
/** Reads the measured tree of the Specimo screen from React's own tree. Pass StyleSheet.flatten as `flatten`. */
export declare function collectTree(fiber: unknown, options?: { rootTestID?: string; flatten?: (style: unknown) => unknown }): SpecimoTreeNode | null;
export declare function findRoots(): unknown[];
/** For builds without React's devtools hook: call before React Native renders. Returns false when a hook exists. */
export declare function installReporterHook(): boolean;
/** The measured tree of the Specimo screen that is on screen now, or null. */
export declare function readTree(options?: { flatten?: (style: unknown) => unknown }): SpecimoTreeNode | null;
export declare function resolveStyle(style: Record<string, unknown>, type: SpecimoTreeNode['type']): Partial<SpecimoTreeNode>;
