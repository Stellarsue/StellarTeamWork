import { z } from "zod";
import type {
  ListLocalCodexThreadsResponse,
  LocalCodexThreadDetail,
} from "../types/local-codex";

const LocalCodexMessageSchema = z.object({
  ordinal: z.number().int().nonnegative().catch(0),
  role: z.enum(["user", "assistant", "progress"]).catch("assistant"),
  text: z.string().catch(""),
  time: z.number().nullable().catch(null),
});

export const LocalCodexThreadRecordSchema = z.object({
  id: z.string().catch(""),
  source_id: z.string().catch(""),
  local_thread_id: z.string().catch(""),
  local_project_id: z.string().nullable().catch(null),
  project_id: z.string().nullable().catch(null),
  title: z.string().catch(""),
  updated: z.number().nullable().catch(null),
  archived: z.boolean().catch(false),
  model: z.string().nullable().catch(null),
  branch: z.string().nullable().catch(null),
});

export const LocalCodexThreadListSchema = z.object({
  threads: z.array(LocalCodexThreadRecordSchema).catch([]),
  total: z.number().int().nonnegative().catch(0),
});

export const LocalCodexThreadDetailSchema = LocalCodexThreadRecordSchema.extend({
  messages: z.array(LocalCodexMessageSchema).catch([]),
});

export const EMPTY_LOCAL_CODEX_THREAD_LIST: ListLocalCodexThreadsResponse = { threads: [], total: 0 };
export const EMPTY_LOCAL_CODEX_THREAD_DETAIL: LocalCodexThreadDetail = {
  id: "",
  source_id: "",
  local_thread_id: "",
  local_project_id: null,
  project_id: null,
  title: "",
  updated: null,
  archived: false,
  model: null,
  branch: null,
  messages: [],
};
