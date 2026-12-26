import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useWorkspaceId } from "../hooks";
import type { CreateAccountingEntryRequest } from "../types";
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
