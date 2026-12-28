import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useWorkspaceId } from "../hooks";
import type { AccountingCategory, CreateAccountingCategoryRequest, CreateAccountingEntryRequest, UpdateAccountingEntryRequest } from "../types";
import { accountingKeys } from "./queries";

export function useCreateAccountingEntry() {
  const queryClient = useQueryClient();
  const workspaceId = useWorkspaceId();
  return useMutation({
    mutationFn: (data: CreateAccountingEntryRequest) => api.createAccountingEntry(data, { workspaceId }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: accountingKeys.all(workspaceId) });
    },
  });
}

export function useCreateAccountingCategory() {
  const queryClient = useQueryClient();
  const workspaceId = useWorkspaceId();
  return useMutation({
    mutationFn: (data: CreateAccountingCategoryRequest) =>
      api.createAccountingCategory(data, { workspaceId }),
    onSuccess: (category) => {
      queryClient.setQueryData<AccountingCategory[]>(
        accountingKeys.categories(workspaceId),
        (current) => current && !current.some((item) => item.id === category.id)
          ? [...current, category]
          : current,
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: accountingKeys.categories(workspaceId) });
    },
  });
}

export function useUpdateAccountingEntry() {
  const queryClient = useQueryClient();
  const workspaceId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & UpdateAccountingEntryRequest) =>
      api.updateAccountingEntry(id, data, { workspaceId }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: accountingKeys.all(workspaceId) });
    },
  });
}
