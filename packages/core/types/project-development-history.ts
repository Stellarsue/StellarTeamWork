export interface ProjectDevelopmentHistoryMessage {
  role: "user" | "assistant" | "progress";
  content: string;
  time: number | null;
  ordinal: number;
}

export interface ProjectDevelopmentHistoryConversation {
  id: string;
  title: string;
  model: string | null;
  updated: number | null;
  message_count: number;
  request_markdown: string;
  resolution_markdown: string;
  messages: ProjectDevelopmentHistoryMessage[];
}

export interface ProjectDevelopmentHistoryWeek {
  week_start: string;
  week_end: string;
  thread_count: number;
  message_count: number;
  summary_markdown: string;
  conversations: ProjectDevelopmentHistoryConversation[];
}

export interface ProjectDevelopmentHistoryConfig {
  id: string;
  project_id: string;
  agent_id: string;
  agent_name: string;
  created_at: string;
  refreshed_at: string;
}

export interface ProjectDevelopmentHistoryResponse {
  created: boolean;
  config: ProjectDevelopmentHistoryConfig | null;
  weeks: ProjectDevelopmentHistoryWeek[];
  total_threads: number;
  total_messages: number;
}
