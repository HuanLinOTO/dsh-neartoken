import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots';
import type { NearTokenApi } from './api.ts';
interface OptionsProps extends PropsLocale<'modelGroups'> {
    api: NearTokenApi;
    session: string;
    model: string;
    locked: boolean;
}
export declare function ProviderOptions({ api, session, model, locked, t }: OptionsProps): import("react").JSX.Element;
export {};
