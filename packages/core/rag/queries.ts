import { queryOptions } from "@tanstack/react-query";
import { api } from "../api";

/** Workspace-scoped cache keys for the settings RAG inspector. */
export const ragKeys = {
  all: (workspaceId: string) => ["rag", workspaceId] as const,
  library: (workspaceId: string) => [...ragKeys.all(workspaceId), "library"] as const,
  scope: (workspaceId: string, scopeId: string) =>
    [...ragKeys.all(workspaceId), "scope", scopeId] as const,
  source: (workspaceId: string, sourceId: string) =>
    [...ragKeys.all(workspaceId), "source", sourceId] as const,
  run: (workspaceId: string, runId: string) =>
    [...ragKeys.all(workspaceId), "run", runId] as const,
};

export function ragLibraryOptions(workspaceId: string) {
  return queryOptions({
    queryKey: ragKeys.library(workspaceId),
    queryFn: () => api.getWorkspaceRagLibrary(workspaceId),
    enabled: !!workspaceId,
  });
}

export function ragScopeOptions(workspaceId: string, scopeId: string) {
  return queryOptions({
    queryKey: ragKeys.scope(workspaceId, scopeId),
    queryFn: () => api.getWorkspaceRagScope(workspaceId, scopeId),
    enabled: !!workspaceId && !!scopeId,
  });
}

export function ragSourceOptions(workspaceId: string, sourceId: string) {
  return queryOptions({
    queryKey: ragKeys.source(workspaceId, sourceId),
    queryFn: () => api.getWorkspaceRagSource(workspaceId, sourceId),
    enabled: !!workspaceId && !!sourceId,
  });
}

export function ragRunOptions(workspaceId: string, runId: string) {
  return queryOptions({
    queryKey: ragKeys.run(workspaceId, runId),
    queryFn: () => api.getWorkspaceRagRun(workspaceId, runId),
    enabled: !!workspaceId && !!runId,
  });
}
