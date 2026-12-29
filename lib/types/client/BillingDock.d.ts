import type { Context as ClientContext } from '@deepseek-ai/cordis';
import type { NearTokenApi } from './api.ts';
import { type GroupKey } from './locales.ts';
type Translate = (key: GroupKey, params?: Record<string, string>) => string;
/** Register the NearToken composer-dock billing pill and popover. */
export declare function registerBillingDock(scope: ClientContext, api: NearTokenApi, t: Translate): void;
export {};
