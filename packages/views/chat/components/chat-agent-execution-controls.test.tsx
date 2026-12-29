// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@multica/core/i18n/react";
import type { Agent } from "@multica/core/types";
import { describe, expect, it, vi } from "vitest";
import enAgents from "../../locales/en/agents.json";
import enCommon from "../../locales/en/common.json";
import enIssues from "../../locales/en/issues.json";
import { ChatAgentExecutionControls } from "./chat-agent-execution-controls";

const TEST_RESOURCES = {
  en: { common: enCommon, agents: enAgents, issues: enIssues },
};

const RUNTIME = {
  id: "runtime-1",
  workspace_id: "ws-1",
  provider: "codex",
  status: "online",
};
const AGENT = {
  id: "agent-1",
  workspace_id: "ws-1",
  runtime_id: "runtime-1",
  model: "gpt-6.3-astra",
  thinking_level: "high",
} as unknown as Agent;

const mockUpdateAgent = vi.hoisted(() =>
  vi.fn(async (_id: string, data: Record<string, unknown>) => ({
    ...AGENT,
    ...data,
  })),
);

vi.mock("@multica/core/api", () => ({
  api: { updateAgent: mockUpdateAgent },
}));

vi.mock("@multica/core/runtimes", () => ({
  runtimeListOptions: (wsId: string) => ({
    queryKey: ["runtimes", wsId],
    queryFn: async () => [RUNTIME],
  }),
  runtimeModelsOptions: (runtimeId: string | null) => ({
    queryKey: ["runtime-models", runtimeId],
    queryFn: async () => ({
      models: [
        {
          id: "gpt-6.3-astra",
          label: "GPT-6.3 Astra",
          provider: "openai",
          default: true,
          thinking: {
            supported_levels: [
              { value: "low", label: "Low" },
              { value: "high", label: "High" },
            ],
            default_level: "low",
          },
        },
      ],
      unavailableModels: [],
      supported: true,
    }),
  }),
  refreshRuntimeModels: vi.fn(),
}));

vi.mock("@multica/core/permissions", () => ({
  useAgentPermissions: () => ({ canEdit: { allowed: true } }),
}));

vi.mock("@multica/core/hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/hooks")>()),
  useWorkspaceId: () => "ws-1",
}));

vi.mock("@multica/core/workspace/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/workspace/queries")>()),
  cacheAgentResponse: vi.fn(),
}));

vi.mock("../../agents/components/inspector/use-execution-controls", () => ({
  useExecutionControls: () => ({
    qoderRuntime: false,
    canDiscoverRuntimeModels: true,
    runtimeDefaultModel: null,
    changeModel: vi.fn(),
  }),
}));

function renderControls(agent: Agent = AGENT) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <I18nProvider locale="en" resources={TEST_RESOURCES}>
      <QueryClientProvider client={queryClient}>
        <ChatAgentExecutionControls agent={agent} userId="user-1" />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

describe("ChatAgentExecutionControls", () => {
  it("shows the selected model and reasoning level on the composer", async () => {
    renderControls();

    const trigger = await screen.findByRole("button", { name: "Model / Thinking" });
    expect(trigger).toHaveTextContent("GPT-6.3 Astra");
    expect(trigger).toHaveTextContent("High");
  });

  it("shows the runtime catalog default when the agent has no model override", async () => {
    renderControls({ ...AGENT, model: "", thinking_level: "" } as Agent);

    const trigger = await screen.findByRole("button", { name: "Model / Thinking" });
    await waitFor(() => expect(trigger).toHaveTextContent("GPT-6.3 Astra"));
  });

  it("hides the reasoning controls when the runtime default has no known capability", async () => {
    renderControls({ ...AGENT, model: "", thinking_level: "" } as Agent);

    fireEvent.click(await screen.findByRole("button", { name: "Model / Thinking" }));

    expect(
      screen.queryByRole("button", {
        name: enAgents.pickers.thinking_clear_title,
      }),
    ).toBeNull();
  });

  it("resets the reasoning override from the compact popover", async () => {
    mockUpdateAgent.mockClear();
    renderControls();

    fireEvent.click(await screen.findByRole("button", { name: "Model / Thinking" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: enAgents.pickers.thinking_clear_title,
      }),
    );

    await waitFor(() =>
      expect(mockUpdateAgent).toHaveBeenCalledWith("agent-1", {
        thinking_level: "",
      }),
    );
  });
});
