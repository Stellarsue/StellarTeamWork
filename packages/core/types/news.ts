export interface NewsArticle {
  title: string;
  url: string;
  description: string;
  content: string;
  source: string;
  publishedAt: string;
  imageUrl: string;
  provider: string;
}

export interface NewsProviderStatus {
  name: string;
  provider: string;
  status: string;
  count: number;
  error?: string;
  durationMs: number;
}

export interface NewsSearchResponse {
  query: string;
  articles: NewsArticle[];
  providers: NewsProviderStatus[];
  total: number;
}

export interface NewsEngineConfig {
  provider: string;
  endpoint: string;
  configured: boolean;
  apiKeyConfigured: boolean;
  source: "workspace" | "environment" | "";
}

export interface NewsSearchRequest {
  query: string;
  language?: string;
  count?: number;
  limit?: number;
  maxResults?: number;
  days?: number;
  freshness?: string;
  from?: string;
  to?: string;
  signal?: AbortSignal;
}
