import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "../../test/i18n";
import { RagDebugTab } from "./rag-debug-tab";

const h = vi.hoisted(() => ({
  debugWorkspaceRag: vi.fn(),
}));

vi.mock("@multica/core/api", () => ({
  api: h,
}));
vi.mock("@multica/core/paths", () => ({
  useCurrentWorkspace: () => ({ id: "workspace-1", name: "Acme" }),
}));

function renderTab() {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return renderWithI18n(
    <QueryClientProvider client={queryClient}>
      <RagDebugTab />
    </QueryClientProvider>,
  );
}

describe("RagDebugTab", () => {
  beforeEach(() => {
    h.debugWorkspaceRag.mockReset();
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
  });

  it("sends the session and query, then renders retrieval hits", async () => {
    renderTab();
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

  it("requires a session and query before calling the API", () => {
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Run query" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter both a chat session ID and a query.",
    );
    expect(h.debugWorkspaceRag).not.toHaveBeenCalled();
  });
});
