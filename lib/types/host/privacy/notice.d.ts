/**
 * What the model is told about placeholders.
 *
 * The upstream never sees a real value, so the only way a model can use one is to
 * pass the placeholder through. Left unsaid, a placeholder reads like a template
 * variable to be built, escaped, or reconstructed — which is exactly what a model
 * that cannot see the value will try.
 *
 * Registered with `interpolate: false`: the example placeholder in this text is
 * literal, not a prompt variable.
 *
 * @module
 */
/** The prompt section that explains placeholders. */
export declare const PRIVACY_NOTICE: string;
