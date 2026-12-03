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
