/**
 * The optional shared picker, resolved at run time.
 *
 * `dsh-unified-model` is an OPTIONAL peer of this plugin. A profile that mounts
 * it gets one session model picker shared with `/model`; a profile without it
 * keeps the shipped model menu plus NearToken's own group level. Three rules keep
 * that optional, and each one is load-bearing:
 *
 * 1. No static import. The client bundle is a CommonJS factory whose `require` is
 *    the module table; a static specifier for a package the profile does not serve
 *    throws while the bundle loads and takes the settings page and the masked-text
 *    rule down with it. Reading it inside this module's own function instead makes
 *    absence an ordinary thrown error the caller absorbs.
 * 2. No bundling. `ModelSelect` in session mode reads the runtime its own Client
 *    plugin publishes, so an inlined copy would be a different instance with no
 *    runtime to read: an empty seat rather than a working picker.
 * 3. No type import either. The faces below restate just the props this plugin
 *    passes, so building this repo needs neither the package nor a supply-chain
 *    exemption for it; a drift on either side is a type error here, not a crash
 *    on somebody's page.
 *
 * @module
 */
import type { ReactNode } from 'react'

/** The module table's synchronous require, injected into the CJS client factory. */
declare const require: (specifier: string) => unknown

/** One billing group a catalog variant routes through. */
export interface SharedBillingGroup {
  readonly group: string
  readonly ratio?: string
}

/** One reasoning effort a model exposes. */
export interface SharedReasoningEffort {
  readonly id: string
  readonly name: string
  readonly description?: string
}

/** A model's reasoning capability, as the picker's slider reads it. */
export interface SharedReasoning {
  readonly efforts: readonly SharedReasoningEffort[]
  readonly defaultEffort?: string
}

/** One catalog model, in the shape the shared picker consumes. */
export interface SharedCatalogModel {
  readonly id: string
  readonly name: string
  readonly billingGroup?: SharedBillingGroup
  readonly description?: string
  readonly reasoning?: SharedReasoning
  readonly badge?: {
    readonly text: string | Readonly<Record<string, string>>
    readonly tone: 'info' | 'success' | 'warning' | 'neutral'
  }
}

/** One provider group and the models it offers. */
export interface SharedCatalogProvider<M extends SharedCatalogModel = SharedCatalogModel> {
  readonly id: string
  readonly name: string
  readonly models: readonly M[]
}

/** A provider whose catalog failed to load. */
export interface SharedCatalogFailure {
  readonly id: string
  readonly name: string
  readonly message: string
}

/** The catalog the picker renders. */
export interface SharedModelCatalog {
  readonly groups: readonly SharedCatalogProvider[]
  readonly failures: readonly SharedCatalogFailure[]
}

/** The committed selection: provider, model, and the two optional levels. */
export interface ModelSelectionValue {
  readonly provider: string
  readonly model: string
  readonly group?: string
  readonly reasoningEffort?: string
}

/** One bracketed group tag the picker hands to `renderTag`. */
export interface SharedVariantTag {
  readonly text: string
  readonly hue: number
}

/** Props of the picker's extra-menu row. */
export interface SharedExtraMenuProps {
  readonly label: ReactNode
  readonly value?: ReactNode
  readonly disabled?: boolean
  readonly children: ReactNode
}

/** Props of one row inside an extra menu's pane. */
export interface SharedExtraMenuItemProps {
  readonly label: ReactNode
  readonly value?: ReactNode
  readonly checked?: boolean
  readonly disabled?: boolean
  readonly onSelect: () => void | boolean | Promise<void | boolean>
}

/** The `ExtraMenu` face: a row plus the item child rendered in its pane. */
export interface ExtraMenuFace {
  (props: SharedExtraMenuProps): ReactNode
  readonly Item: (props: SharedExtraMenuItemProps) => ReactNode
}

/** The props this plugin passes to the shared picker (session mode). */
export interface SharedModelSelectProps {
  readonly session?: string
  readonly catalog?: SharedModelCatalog
  readonly value?: ModelSelectionValue | null
  readonly showGroup?: boolean
  readonly showRatio?: boolean
  readonly renderTag?: (tag: SharedVariantTag, providerId: string) => ReactNode
  readonly disabled?: boolean
  readonly loading?: boolean
  readonly error?: string | null
  readonly onReload?: () => void
  readonly onChange?: (selection: ModelSelectionValue) => Promise<boolean> | boolean | void
  readonly extra?: readonly ReactNode[]
}

/** The three faces of `dsh-unified-model` this plugin consumes. */
export interface SharedPickerModule {
  readonly ModelSelect: (props: SharedModelSelectProps) => ReactNode
  readonly ExtraMenu: ExtraMenuFace
  readonly config: {
    /** Turn the shared picker's own composer takeover on or off for this page. */
    composer(option: { readonly enable: boolean }): void
  }
}

/**
 * Read the shared picker from the module table.
 * @returns the module, or undefined when the profile does not serve it.
 */
export async function loadSharedPicker(): Promise<SharedPickerModule | undefined> {
  try {
    const loaded = require('dsh-unified-model') as Partial<SharedPickerModule> & {
      readonly default?: Partial<SharedPickerModule>
    }
    /** Some interop paths hand a CJS namespace back under `default`. */
    const candidate = typeof loaded.ModelSelect === 'function' ? loaded : loaded.default
    if (candidate === undefined
      || typeof candidate.ModelSelect !== 'function'
      || typeof candidate.ExtraMenu !== 'function'
      || typeof candidate.config?.composer !== 'function') return undefined
    return candidate as SharedPickerModule
  } catch {
    /** Not served by this profile: the shipped menu stays the model surface. */
    return undefined
  }
}
