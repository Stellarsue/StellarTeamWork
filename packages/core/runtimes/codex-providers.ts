import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { AgentRuntime, CodexModelProvider, CodexProviderSwitchRequest } from "../types";
import { runtimeKeys } from "./queries";

export const codexProviderKeys = {
  all: () => ["runtimes", "codex-providers"] as const,
  forRuntime: (runtimeId: string) => [...codexProviderKeys.all(), runtimeId] as const,
};

const POLL_INTERVAL_MS = 500;
const POLL_TIMEOUT_MS = 110_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseProvider(value: unknown): CodexModelProvider | null {
  if (!isRecord(value) || typeof value.id !== "string" || value.id.length === 0) {
    return null;
  }
  const provider: CodexModelProvider = { id: value.id };
  for (const key of ["name", "base_url", "wire_api"] as const) {
    if (typeof value[key] === "string" && value[key]) provider[key] = value[key];
  }
  for (const key of ["requires_openai_auth", "supports_websockets"] as const) {
    if (typeof value[key] === "boolean") provider[key] = value[key];
  }
  return provider;
}

export function getCodexProvidersFromRuntime(runtime: AgentRuntime): {
  currentProvider: string;
  providers: CodexModelProvider[];
} {
  const metadata = runtime.metadata;
  const currentProvider =
    typeof metadata.codex_model_provider === "string"
      ? metadata.codex_model_provider.trim()
      : "";
  const rawProviders = Array.isArray(metadata.codex_model_providers)
    ? metadata.codex_model_providers
    : [];
  const providers = rawProviders
    .map(parseProvider)
    .filter((provider): provider is CodexModelProvider => provider !== null)
    .sort((a, b) => a.id.localeCompare(b.id));
  return { currentProvider, providers };
}

export async function resolveCodexProviderSwitch(
  runtimeId: string,
  providerId: string,
): Promise<CodexProviderSwitchRequest> {
  const initial = await api.initiateCodexProviderSwitch(runtimeId, providerId);
  const startedAt = Date.now();
  let current = initial;
  while (current.status === "pending" || current.status === "running") {
    if (Date.now() - startedAt > POLL_TIMEOUT_MS) {
      throw new Error("Codex provider switch timed out");
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    current = await api.getCodexProviderSwitchResult(runtimeId, initial.id);
  }
  if (current.status !== "completed") {
    throw new Error(current.error || `Codex provider switch failed (${current.status})`);
  }
  return current;
}

export function codexProviderOptions(runtimeId: string | null | undefined) {
  return queryOptions({
    queryKey: runtimeId
      ? codexProviderKeys.forRuntime(runtimeId)
      : codexProviderKeys.all(),
    queryFn: async () => ({ providers: [], currentProvider: "" }),
    enabled: false,
  });
}

export function useSwitchCodexProvider(wsId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ runtimeId, providerId }: { runtimeId: string; providerId: string }) =>
      resolveCodexProviderSwitch(runtimeId, providerId),
    onSuccess: (result, variables) => {
      queryClient.setQueryData(codexProviderKeys.forRuntime(variables.runtimeId), {
        providers: result.providers ?? [],
        currentProvider: result.current_provider ?? variables.providerId,
      });
    },
    onSettled: (_result, _error, variables) => {
      if (!variables) return;
      queryClient.invalidateQueries({ queryKey: runtimeKeys.all(wsId) });
      queryClient.invalidateQueries({ queryKey: codexProviderKeys.forRuntime(variables.runtimeId) });
    },
  });
}
