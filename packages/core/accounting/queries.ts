import { queryOptions } from "@tanstack/react-query";
import { api } from "../api";
import type { AccountingEntry } from "../types";

export const accountingKeys = {
  all: (workspaceId: string) => ["accounting", workspaceId] as const,
  categories: (workspaceId: string) => [...accountingKeys.all(workspaceId), "categories"] as const,
  entries: (workspaceId: string, from?: string, to?: string) =>
    [...accountingKeys.all(workspaceId), "entries", from ?? null, to ?? null] as const,
  summary: (workspaceId: string, month: string) => [...accountingKeys.all(workspaceId), "summary", month] as const,
};

export function accountingCategoriesOptions(workspaceId: string) {
  return queryOptions({
    queryKey: accountingKeys.categories(workspaceId),
    queryFn: () => api.listAccountingCategories({ workspaceId }),
    staleTime: 30_000,
  });
}

export function accountingEntriesOptions(workspaceId: string, params?: { from?: string; to?: string }) {
  return queryOptions({
    queryKey: accountingKeys.entries(workspaceId, params?.from, params?.to),
    queryFn: () => api.listAccountingEntries(params, { workspaceId }),
    staleTime: 30_000,
  });
}

export function accountingSummaryOptions(workspaceId: string, month: string) {
  return queryOptions({
    queryKey: accountingKeys.summary(workspaceId, month),
    queryFn: () => api.getAccountingSummary(month, { workspaceId }),
    staleTime: 30_000,
  });
}

export function sortAccountingEntries(entries: AccountingEntry[]): AccountingEntry[] {
  return [...entries].sort((a, b) => {
    const dateOrder = new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime();
    return dateOrder || new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
}

