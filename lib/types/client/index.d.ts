import type { Context as ClientContext } from '@deepseek-ai/cordis';
import { type GroupKey } from './locales.ts';
declare module '@deepseek-ai/dsh-client-ui-slots' {
    interface LocaleNamespaceMap {
        modelGroups: GroupKey;
    }
}
export declare const inject: string[];
export declare function apply(ctx: ClientContext): void;
