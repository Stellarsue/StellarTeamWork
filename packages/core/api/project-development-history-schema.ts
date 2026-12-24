import { z } from "zod";
import type { ProjectDevelopmentHistoryResponse } from "../types/project-development-history";

const ProjectDevelopmentHistoryMessageSchema = z.object({
  role: z.enum(["user", "assistant", "progress"]).catch("progress"),
  content: z.string().catch(""),
  time: z.number().nullable().catch(null),
  ordinal: z.number().int().nonnegative().catch(0),
});

const ProjectDevelopmentHistoryConversationSchema = z.object({
  id: z.string().catch(""),
  title: z.string().catch(""),
  model: z.string().nullable().catch(null),
  updated: z.number().nullable().catch(null),
  message_count: z.number().int().nonnegative().catch(0),
  request_markdown: z.string().catch(""),
  resolution_markdown: z.string().catch(""),
  messages: z.array(ProjectDevelopmentHistoryMessageSchema).catch([]),
});

const ProjectDevelopmentHistoryWeekSchema = z.object({
  week_start: z.string().catch(""),
  week_end: z.string().catch(""),
  thread_count: z.number().int().nonnegative().catch(0),
  message_count: z.number().int().nonnegative().catch(0),
  summary_markdown: z.string().catch(""),
  conversations: z.array(ProjectDevelopmentHistoryConversationSchema).catch([]),
});

const ProjectDevelopmentHistoryConfigSchema = z.object({
  id: z.string().catch(""),
  project_id: z.string().catch(""),
  agent_id: z.string().catch(""),
  agent_name: z.string().catch(""),
  created_at: z.string().catch(""),
  refreshed_at: z.string().catch(""),
});

export const ProjectDevelopmentHistoryResponseSchema = z.object({
  created: z.boolean().catch(false),
  config: ProjectDevelopmentHistoryConfigSchema.nullable().catch(null),
  weeks: z.array(ProjectDevelopmentHistoryWeekSchema).catch([]),
  total_threads: z.number().int().nonnegative().catch(0),
  total_messages: z.number().int().nonnegative().catch(0),
});

export const EMPTY_PROJECT_DEVELOPMENT_HISTORY: ProjectDevelopmentHistoryResponse = {
  created: false,
  config: null,
  weeks: [],
  total_threads: 0,
  total_messages: 0,
};
