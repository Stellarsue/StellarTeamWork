import { z } from "zod";

export const ProjectGitCommitSchema = z.object({
  sha: z.string().catch(""),
  short_sha: z.string().catch(""),
  parent_shas: z.array(z.string()).catch([]),
  message: z.string().catch(""),
  author_name: z.string().catch(""),
  authored_at: z.string().nullable().catch(null),
  url: z.string().nullable().catch(null),
});

export const LocalGitHistoryResultSchema = z.object({
  ok: z.boolean().catch(false),
  commits: z.array(ProjectGitCommitSchema).catch([]),
  reason: z
    .enum(["not_absolute", "not_repo", "unsupported", "error"])
    .nullable()
    .optional()
    .catch(null),
  error: z.string().nullable().optional().catch(null),
});

const GithubCommitSchema = z.object({
  sha: z.string().catch(""),
  html_url: z.string().nullable().catch(null),
  parents: z
    .array(z.object({ sha: z.string().catch("") }))
    .catch([]),
  commit: z
    .object({
      message: z.string().catch(""),
      author: z
        .object({
          name: z.string().catch(""),
          date: z.string().nullable().catch(null),
        })
        .nullable()
        .catch(null),
    })
    .catch({ message: "", author: null }),
});

export const GithubCommitListSchema = z.array(GithubCommitSchema).catch([]);
