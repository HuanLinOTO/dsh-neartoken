import type { SpotlightTrace } from '../protocol.ts';
export interface SpotlightResultViewProps {
    readonly trace: SpotlightTrace;
    readonly viewAllLabel?: string;
    readonly viewKeptLabel?: string;
}
/**
 * Render one Spotlight-scored toolcall result with left score heatmap and
 * full-line adopted highlights.
 */
export declare function SpotlightResultView({ trace, viewAllLabel, viewKeptLabel, }: SpotlightResultViewProps): import("react").JSX.Element;
