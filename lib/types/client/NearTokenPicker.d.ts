import type { ModelDirectory } from '@deepseek-ai/dsh-client-ui-model-selection/client';
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots';
import type { NearTokenApi } from './api.ts';
export interface PickerInjected {
    api: NearTokenApi;
    directory: ModelDirectory;
}
type Props = PropsRuntime<'conversation.input.model'> & PropsLocale<'modelGroups'> & PickerInjected;
export declare function NearTokenPicker(props: Props): import("react").JSX.Element;
export {};
