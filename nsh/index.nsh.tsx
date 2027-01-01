import type { DshNshAPI } from "@dsh-nsh/extensions";
import { apply, inject } from "./apply";

export default function activate(api: DshNshAPI) {
  return api.onEnabled("io.github.huanlinoto.dsh-neartoken", { inject, apply });
}
