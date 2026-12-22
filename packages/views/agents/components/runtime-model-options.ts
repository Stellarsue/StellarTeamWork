import type { RuntimeModel } from "@multica/core/types";

// A direct API profile owns its default even when discovery is offline or
// the client still has a cached catalog from an older CLI-backed runtime.
export function runtimeModelOptions(
  configuredModel: string,
  discovered?: RuntimeModel[],
): RuntimeModel[] {
  if (!configuredModel) return discovered ?? [];
  return [
    {
      id: configuredModel,
      label: configuredModel,
      provider: configuredModel.toLowerCase().includes("minimax")
        ? "minimax"
        : "openai-compatible",
      default: true,
    },
  ];
}
