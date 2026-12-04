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
export const PRIVACY_NOTICE = [
  'Private values in this conversation are replaced by placeholders of the form {{KIND_xxxxxxxx}} before a request leaves the machine.',
  'A placeholder stands for the exact value it replaced. Wherever you need that value, pass the placeholder through unchanged.',
  'Never escape, split, join, decode, or reinterpret one, and never treat one as a template variable: a placeholder given as a tool argument reaches the tool as the real value.',
  'Placeholders also appear in tool output, where they mean the same thing.',
].join(' ')
