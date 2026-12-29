export interface ProjectGitCommit {
  sha: string;
  short_sha: string;
  parent_shas: string[];
  message: string;
  author_name: string;
  authored_at: string | null;
  url: string | null;
}

export type LocalGitHistoryReason =
  | "not_absolute"
  | "not_repo"
  | "unsupported"
  | "error";

export interface LocalGitHistoryResult {
  ok: boolean;
  commits: ProjectGitCommit[];
  reason?: LocalGitHistoryReason;
  error?: string;
}
