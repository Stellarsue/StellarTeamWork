import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useWorkspaceId } from "../hooks";
import { issueKeys } from "./queries";

export function useCreateIssueFollowUpAutopilot() {
  const queryClient = useQueryClient();
  const workspaceId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ issueId, autopilotId }: { issueId: string; autopilotId: string }) =>
      api.createIssueFollowUpAutopilot(issueId, { autopilot_id: autopilotId }),
    onSettled: (_data, _error, variables) => {
      queryClient.invalidateQueries({
        queryKey: issueKeys.followUpAutopilots(workspaceId, variables.issueId),
      });
    },
  });
}

export function useDeleteIssueFollowUpAutopilot() {
  const queryClient = useQueryClient();
  const workspaceId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ issueId, autopilotId }: { issueId: string; autopilotId: string }) =>
      api.deleteIssueFollowUpAutopilot(issueId, autopilotId),
    onSettled: (_data, _error, variables) => {
      queryClient.invalidateQueries({
        queryKey: issueKeys.followUpAutopilots(workspaceId, variables.issueId),
      });
    },
  });
}
