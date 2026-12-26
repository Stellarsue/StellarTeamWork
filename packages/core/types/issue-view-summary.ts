export type IssueViewSummaryStatus = "pending" | "completed" | "failed";

export interface IssueViewSummaryTask {
  identifier: string;
  title: string;
  status: string;
  status_category: string | null;
  updated_at: string;
}

export interface IssueViewSummarySnapshot {
  view_name: string;
  generated_at: string;
  total: number;
  completed_task_count: number;
  aggregates: {
    statuses: Record<string, number>;
    priorities: Record<string, number>;
  };
  completed_tasks: IssueViewSummaryTask[];
  tasks: IssueViewSummaryTask[];
  truncated: boolean;
}

export interface IssueViewSummary {
  id: string;
  workspace_id: string;
  view_id: string;
  creator_id: string;
  agent_id: string;
  chat_session_id: string;
  generation: number;
  status: IssueViewSummaryStatus;
  snapshot: IssueViewSummarySnapshot;
  content: string | null;
  task_count: number;
  completed_task_count: number;
  started_at: string;
  completed_at: string | null;
  updated_at: string;
}
