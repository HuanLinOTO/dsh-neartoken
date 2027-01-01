// Host and all three clients share the same wire contracts.
import type { NearTokenStatus } from "../../src/protocol";

export type Status = Omit<NearTokenStatus, "tokenName">;
export type {
  BeginAuthorizationOutcome as Grant,
  NearTokenGroupState as Group,
  NearTokenImagesState as Images,
  NearTokenLinkPatch as LinkPatch,
  NearTokenLinkState as Link,
  NearTokenModelsState as Models,
  NearTokenSpotlightPatch as SpotlightPatch,
  NearTokenSpotlightProbeResult as SpotlightProbe,
  NearTokenSpotlightState as Spotlight,
  NearTokenUsageRange as WindowName,
  NearTokenUsageState as Usage,
} from "../../src/protocol";
