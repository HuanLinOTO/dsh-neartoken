import type { DshGoDeps, DshGoPanelDef } from './types.ts';
/**
 * Build the panel the App draws, over the dependencies the composition wired.
 * @param deps - the catalog, the model switch, and the endpoint writes.
 * @returns the panel definition: a synchronous view, one data snapshot, seven actions.
 */
export declare function modelsPanel(deps: DshGoDeps): DshGoPanelDef;
