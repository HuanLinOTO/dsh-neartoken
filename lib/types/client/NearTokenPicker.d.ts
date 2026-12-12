import type { ModelDirectory } from '@deepseek-ai/dsh-client-ui-model-selection/client';
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots';
import type { SharedPickerModule } from './unified-model.ts';
import type { NearTokenApi } from './api.ts';
/** What the seat hands the picker: the Host API, the session's directory, the shared module. */
export interface PickerInjected {
    api: NearTokenApi;
    directory: ModelDirectory;
    /** The shared picker read from the module table; present only when the profile serves it. */
    shared: SharedPickerModule;
}
type Props = PropsRuntime<'conversation.input.model'> & PropsLocale<'modelGroups'> & PickerInjected;
/**
 * One conversation's model seat, keyed by session so a switch remounts it.
 * @param props - the seat's runtime props plus {@link PickerInjected}.
 * @returns the shared picker, wired to NearToken's own catalog and groups.
 */
export declare function NearTokenPicker(props: Props): import("react").JSX.Element;
export {};
