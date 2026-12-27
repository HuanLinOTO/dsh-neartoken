import { type OfferingMatch } from './chat-select.ts';
import type { NearTokenRoute } from './pricing.ts';
import type { NearTokenSessionPreferences } from './session-preference.ts';
/** The menu previews the same route the adapter uses, even on a cold start. */
export declare function resolveChatGroup(offerings: readonly NearTokenRoute[], preferences: NearTokenSessionPreferences | undefined, lineage: readonly string[], inlineGroup: string | undefined, mode: 'preview' | 'request'): Promise<OfferingMatch | undefined>;
