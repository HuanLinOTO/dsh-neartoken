import type { ProviderCapability } from "@dsh-nsh/extensions";

// The 0.34 Host omits endpoints in /models. The image settings directory
// still identifies image routes, including those sharing a chat endpoint.
export function capability(id: string, imageRoute: boolean): ProviderCapability {
  const name = id.toLowerCase().replace(/^(?:\[[^\]]+\]\s*)+/, "");
  if (/^exa(?:-|$)/.test(name)) return "tool";
  if (imageRoute) return "image";
  // Match route families, not input modalities. A vision chat model can
  // receive an image without being able to generate one.
  if (
    /(?:^|[-/])(video|gif|veo|sora|seedance|kling|hailuo|wanx?|runway|vidu)(?:[-.0-9]|$)/.test(name)
  )
    return "video";
  if (
    /(?:^|[-/])(image|imagine|imagen|seedream|midjourney|flux|dall-?e|ideogram|recraft|nano-banana|sd\d|flow-(?:svg|layers|segments))(?:[-.0-9]|$)/.test(
      name,
    )
  )
    return "image";
  if (/(?:^|[-/])(embed|embedding)(?:[-.0-9]|$)/.test(name)) return "embedding";
  if (/(?:^|[-/])(rerank|reranker)(?:[-.0-9]|$)/.test(name)) return "tool";
  if (/(?:^|[-/])(tts|speech)(?:[-.0-9]|$)/.test(name)) return "tts";
  if (/(?:^|[-/])(transcribe|asr|whisper)(?:[-.0-9]|$)/.test(name)) return "asr";
  if (/(?:^|[-/])(lyria|music)(?:[-.0-9]|$)/.test(name)) return "text2music";
  return "chat";
}
