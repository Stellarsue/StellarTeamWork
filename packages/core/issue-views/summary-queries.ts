import { queryOptions } from "@tanstack/react-query";
import { api } from "../api";

export const issueViewSummaryKeys = {
  all: (wsId: string) => ["issue-view-summaries", wsId] as const,
  detail: (wsId: string, viewId: string) => ["issue-view-summaries", wsId, viewId] as const,
  pending: (wsId: string) => ["issue-view-summaries", wsId, "pending"] as const,
};

export function issueViewSummaryOptions(wsId: string, viewId: string) {
  return queryOptions({
    queryKey: issueViewSummaryKeys.detail(wsId, viewId),
    queryFn: () => api.getIssueViewSummary(viewId),
    enabled: !!wsId && !!viewId,
    refetchInterval: (query) => query.state.data?.status === "pending" ? 5_000 : false,
    refetchOnWindowFocus: true,
  });
}

export function pendingIssueViewSummariesOptions(wsId: string) {
  return queryOptions({
    queryKey: issueViewSummaryKeys.pending(wsId),
    queryFn: () => api.listPendingIssueViewSummaries(),
    enabled: !!wsId,
    refetchInterval: 5_000,
  });
}
