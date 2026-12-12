import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots';
import type { NearTokenApi } from './api.ts';
import type { SharedPickerModule } from './unified-model.ts';
interface OptionsProps extends PropsLocale<'modelGroups'> {
    api: NearTokenApi;
    session: string;
    model: string;
    locked: boolean;
    /** The shared picker's `ExtraMenu`, which renders a row and portals its own pane. */
    menu: SharedPickerModule['ExtraMenu'];
}
export declare function ProviderOptions({ api, session, model, locked, menu, t }: OptionsProps): import("react").JSX.Element;
export {};
