import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  RagLibraryResponse,
  RagRetrievalRunDetailResponse,
  RagRetrievalRunSummary,
  RagScopeDetailResponse,
  RagScopeView,
  RagSourceDetailResponse,
  RagSourceSummary,
} from "@multica/core/types";
import { renderWithI18n } from "../../test/i18n";
import { RagDebugTab } from "./rag-debug-tab";

const h = vi.hoisted(() => ({
  getWorkspaceRagLibrary: vi.fn(),
  getWorkspaceRagScope: vi.fn(),
  getWorkspaceRagSource: vi.fn(),
  getWorkspaceRagRun: vi.fn(),
  debugWorkspaceRag: vi.fn(),
  debugWorkspaceRagScope: vi.fn(),
}));

vi.mock("@multica/core/api", () => ({
  api: h,
}));
vi.mock("@multica/core/paths", () => ({
  useCurrentWorkspace: () => ({ id: "workspace-1", name: "Acme" }),
}));

const scope: RagScopeView = {
  id: "scope-1",
  kind: "chat_session",
  workspace_id: "workspace-1",
  project_id: "",
  folder_id: "",
  session_id: "session-1",
  owner_id: "user-1",
  enabled: true,
  status: "active",
  revision: 1,
  settings: {},
  source_count: 1,
  chunk_count: 2,
  transcript_message_count: 3,
  label: "Session scope",
  updated_at: "2026-12-30T03:00:00Z",
};

const source: RagSourceSummary = {
  id: "source-1",
  source_type: "text",
  source_ref: {},
  title: "Library note",
  content_hash: "hash",
  source_revision: "manual-v1",
  status: "indexed",
  chunk_count: 2,
  scope_keys: ["chat_session:workspace-1:::session-1"],
  scope_ids: ["scope-1"],
  updated_at: "2026-12-30T03:00:00Z",
};

const run: RagRetrievalRunSummary = {
  id: "run-1",
  chat_session_id: "session-1",
  session_title: "Run session",
  query: "needle",
  hit_count: 1,
  scope_count: 1,
  chunk_count: 1,
  policy_revision: "fts-v1",
  created_at: "2026-12-30T03:00:00Z",
};

const library: RagLibraryResponse = {
  stats: {
    scope_count: 1,
    enabled_scope_count: 1,
    source_count: 1,
    indexed_source_count: 1,
    chunk_count: 2,
    transcript_message_count: 3,
    retrieval_run_count: 1,
  },
  scopes: [scope],
  sources: [source],
  runs: [run],
};

const emptyLibrary: RagLibraryResponse = {
  stats: {
    scope_count: 0,
    enabled_scope_count: 0,
    source_count: 0,
    indexed_source_count: 0,
    chunk_count: 0,
    transcript_message_count: 0,
    retrieval_run_count: 0,
  },
  scopes: [],
  sources: [],
  runs: [],
};

const scopeDetail: RagScopeDetailResponse = {
  scope,
  sources: [source],
  runs: [run],
};

const sourceDetail: RagSourceDetailResponse = {
  source,
  chunks: [
    {
      id: "chunk-1",
      chunk_index: 0,
      content: "stored chunk body",
      token_count: 4,
      index_version: "fts-v1",
      metadata: {},
      created_at: "2026-12-30T03:00:00Z",
    },
  ],
};

const runDetail: RagRetrievalRunDetailResponse = {
  id: "run-1",
  chat_session_id: "session-1",
  session_title: "Run session",
  query: "needle",
  scope_ids: ["scope-1"],
  scope_keys: ["chat_session:workspace-1:::session-1"],
  chunk_ids: ["chunk-1"],
  hits: [
    {
      source_id: "source-1",
      source_type: "text",
      scope_key: "chat_session:workspace-1:::session-1",
      title: "Recorded hit",
      content: "recorded chunk",
      score: 0.9,
    },
  ],
  token_count: 10,
  policy_revision: "fts-v1",
  status: "ok",
  created_at: "2026-12-30T03:00:00Z",
};

const scopeDebugResult = {
  query: "needle",
  policy_revision: "fts-v1",
  scope_keys: ["chat_session:workspace-1:::session-1"],
  hits: [
    {
      source_id: "source-1",
      source_type: "text",
      scope_key: "chat_session:workspace-1:::session-1",
      title: "Indexed source phrase",
      content: "a matching chunk from the scope",
      score: 0.95,
    },
  ],
  token_count: 7,
  status: "ok",
};

function renderTab() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return renderWithI18n(
    <QueryClientProvider client={queryClient}>
      <RagDebugTab />
    </QueryClientProvider>,
  );
}

describe("RagDebugTab", () => {
  beforeEach(() => {
    h.getWorkspaceRagLibrary.mockReset();
    h.getWorkspaceRagScope.mockReset();
    h.getWorkspaceRagSource.mockReset();
    h.getWorkspaceRagRun.mockReset();
    h.debugWorkspaceRag.mockReset();
    h.debugWorkspaceRagScope.mockReset();
    h.getWorkspaceRagLibrary.mockResolvedValue(library);
    h.getWorkspaceRagScope.mockResolvedValue(scopeDetail);
    h.getWorkspaceRagSource.mockResolvedValue(sourceDetail);
    h.getWorkspaceRagRun.mockResolvedValue(runDetail);
  });

  it("lists the scopes, sources and runs stored in the workspace", async () => {
    renderTab();
    expect(await screen.findByText("Workspace RAG store")).toBeInTheDocument();
    expect(screen.getByText(/Retrieval is active/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Session scope/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Library note/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /needle/ })).toBeInTheDocument();
  });

  it("opens a scope and runs a retrieval against it", async () => {
    h.debugWorkspaceRagScope.mockResolvedValue(scopeDebugResult);
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: /Session scope/ }));

    expect(await screen.findByText("Scope details")).toBeInTheDocument();
    expect(await screen.findByText("Library note")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Query"), {
      target: { value: "needle" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Run query" }));

    await waitFor(() =>
      expect(h.debugWorkspaceRagScope).toHaveBeenCalledWith("workspace-1", "scope-1", {
        query: "needle",
        topK: 5,
        maxTokens: 1200,
      }),
    );
    expect(await screen.findByText("Indexed source phrase")).toBeInTheDocument();
  });

  it("requires a query before running a scope retrieval", async () => {
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: /Session scope/ }));
    expect(await screen.findByText("Scope details")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Run query" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a query to test retrieval.");
    expect(h.debugWorkspaceRagScope).not.toHaveBeenCalled();
  });

  it("replays a recorded run with its stored hits", async () => {
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: /needle/ }));

    expect(await screen.findByText("Recorded hit")).toBeInTheDocument();
    expect(h.getWorkspaceRagRun).toHaveBeenCalledWith("workspace-1", "run-1");
  });

  it("opens a source and shows its stored chunks", async () => {
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: /Library note/ }));

    expect(await screen.findByText("stored chunk body")).toBeInTheDocument();
    expect(h.getWorkspaceRagSource).toHaveBeenCalledWith("workspace-1", "source-1");
  });

  it("keeps the manual session debug flow working", async () => {
    h.getWorkspaceRagLibrary.mockResolvedValue(emptyLibrary);
    h.debugWorkspaceRag.mockResolvedValue({
      query: "what is indexed?",
      policy_revision: "policy-1",
      scope_keys: ["workspace:workspace-1"],
      hits: [
        {
          source_id: "source-1",
          source_type: "chat_message",
          scope_key: "workspace:workspace-1",
          title: "Indexed message",
          content: "A matching chunk",
          score: 0.91,
        },
      ],
      token_count: 42,
      status: "ok",
    });

    renderTab();
    expect(await screen.findByText("Workspace RAG store")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Chat session ID"), {
      target: { value: "session-1" },
    });
    fireEvent.change(screen.getByLabelText("Query"), {
      target: { value: "what is indexed?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Run query" }));

    await waitFor(() =>
      expect(h.debugWorkspaceRag).toHaveBeenCalledWith("workspace-1", {
        sessionId: "session-1",
        query: "what is indexed?",
        topK: 5,
        maxTokens: 1200,
      }),
    );
    expect(await screen.findByText("Indexed message")).toBeInTheDocument();
    expect(screen.getByText("policy-1")).toBeInTheDocument();
  });
});
