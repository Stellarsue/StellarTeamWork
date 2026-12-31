// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { renderWithI18n } from "../../test/i18n";
import type { InstanceUser } from "@multica/core/types";

const api = vi.hoisted(() => ({
  listInstanceUsers: vi.fn(),
  getInstanceAdminSettings: vi.fn(),
  updateInstanceAdminSettings: vi.fn(),
  createInstanceUser: vi.fn(),
  updateInstanceUser: vi.fn(),
  deleteInstanceUser: vi.fn(),
  setInstanceUserTokenQuota: vi.fn(),
  getInstanceUserAccess: vi.fn(),
  updateInstanceUserRuntimeAccess: vi.fn(),
}));

vi.mock("@multica/core/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/api")>()),
  api,
}));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("@multica/core/auth", () => ({
  useAuthStore: (selector: (state: { user: { id: string } }) => unknown) =>
    selector({ user: { id: "admin-user" } }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../../common/actor-avatar", () => ({
  ActorAvatar: ({ name }: { name?: string }) => <span aria-hidden="true">{name?.slice(0, 1)}</span>,
}));

import { InstanceUserManagementTab } from "./instance-user-management-tab";

const USERS: InstanceUser[] = [
  {
    id: "u1",
    name: "Alice",
    email: "alice@example.test",
    avatar_url: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    disabled: false,
    is_instance_admin: false,
    has_password: true,
    token_quota: { limit: 1000, used: 200, allocated: 600 },
    memberships: [{
      workspace_id: "ws-1",
      workspace_name: "Acme",
      workspace_slug: "acme",
      role: "member",
    }],
  },
  {
    id: "u2",
    name: "Bob",
    email: "bob@example.test",
    avatar_url: null,
    created_at: "2026-01-02T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
    disabled: false,
    is_instance_admin: true,
    has_password: true,
    token_quota: { limit: null, used: 50, allocated: 0 },
    memberships: [],
  },
];

function renderPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return renderWithI18n(
    <QueryClientProvider client={qc}>
      <InstanceUserManagementTab />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.listInstanceUsers.mockResolvedValue(USERS);
  api.getInstanceAdminSettings.mockResolvedValue({
    admin_emails: ["admin@example.test"],
    source: "database",
  });
  api.updateInstanceAdminSettings.mockResolvedValue({
    admin_emails: ["admin@example.test", "ops@example.test"],
    source: "database",
  });
  api.createInstanceUser.mockResolvedValue(USERS[0]);
  api.updateInstanceUser.mockResolvedValue(USERS[0]);
  api.deleteInstanceUser.mockResolvedValue(undefined);
  api.getInstanceUserAccess.mockResolvedValue({ user_id: "u1", workspaces: [], runtimes: [] });
  api.updateInstanceUserRuntimeAccess.mockResolvedValue({
    id: "runtime-1",
    workspace_id: "ws-1",
    daemon_id: "daemon-1",
    name: "Admin runtime",
    custom_name: null,
    runtime_mode: "local",
    provider: "codex",
    launch_header: "",
    status: "online",
    device_info: "",
    metadata: {},
    owner_id: "admin-user",
    visibility: "private",
    shared_with: ["u1"],
    profile_id: null,
    max_concurrent_tasks: null,
    last_seen_at: null,
    created_at: "",
    updated_at: "",
    workspace_name: "Acme",
    assigned: true,
    workspace_member: true,
    token_quota: { limit: 500, used: 0 },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("InstanceUserManagementTab", () => {
  it("updates the instance administrator allowlist", async () => {
    renderPage();
    const input = await screen.findByDisplayValue("admin@example.test");
    fireEvent.change(input, { target: { value: "admin@example.test\nops@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Save allowlist" }));
    await waitFor(() => {
      expect(api.updateInstanceAdminSettings).toHaveBeenCalledWith([
        "admin@example.test",
        "ops@example.test",
      ]);
    });
  });

  it("lists registered users with total quota and protects instance admins", async () => {
    renderPage();
    expect(await screen.findByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("alice@example.test")).toBeInTheDocument();
    expect(screen.getByText("800 left")).toBeInTheDocument();
    expect(screen.getByText("Acme · Member")).toBeInTheDocument();
    expect(screen.getAllByText("Instance admin").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Disable Bob" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Disable Alice" }));
    await waitFor(() => {
      expect(api.updateInstanceUser).toHaveBeenCalledWith("u1", { disabled: true });
    });
    expect(toast.success).toHaveBeenCalled();
  });

  it("filters the list by account or workspace", async () => {
    renderPage();
    await screen.findByText("Alice");
    fireEvent.change(screen.getByRole("textbox", {
      name: "Search by name, login, or workspace",
    }), { target: { value: "bob" } });
    expect(screen.getByText("Bob")).toBeInTheDocument();
    expect(screen.queryByText("Alice")).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", {
      name: "Search by name, login, or workspace",
    }), { target: { value: "acme" } });
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.queryByText("Bob")).not.toBeInTheDocument();
  });

  it("creates a global user with an optional total quota", async () => {
    renderPage();
    await screen.findByText("Alice");
    fireEvent.click(screen.getByRole("button", { name: "Add user" }));
    fireEvent.change(screen.getByLabelText("Username / email"), {
      target: { value: "carol" },
    });
    fireEvent.change(screen.getByLabelText("Display name"), {
      target: { value: "Carol" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct horse" },
    });
    fireEvent.change(screen.getByLabelText("Total token limit"), {
      target: { value: "2,000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create user" }));
    await waitFor(() => {
      expect(api.createInstanceUser).toHaveBeenCalledWith({
        username: "carol",
        password: "correct horse",
        display_name: "Carol",
        token_limit: 2000,
      });
    });
  });

  it("blocks lowering a total quota below the allocated workspace limits", async () => {
    renderPage();
    await screen.findByText("Alice");
    fireEvent.click(screen.getByRole("button", { name: "Edit Alice" }));
    fireEvent.change(screen.getByLabelText("Total token limit"), {
      target: { value: "500" },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("below the 600 tokens");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("saves a runtime assignment together with its workspace token limit", async () => {
    api.getInstanceUserAccess.mockResolvedValue({
      user_id: "u1",
      workspaces: [],
      runtimes: [{
        id: "runtime-1",
        workspace_id: "ws-1",
        daemon_id: "daemon-1",
        name: "Admin runtime",
        custom_name: null,
        runtime_mode: "local",
        provider: "codex",
        launch_header: "",
        status: "online",
        device_info: "",
        metadata: {},
        owner_id: "admin-user",
        visibility: "private",
        shared_with: [],
        profile_id: null,
        max_concurrent_tasks: null,
        last_seen_at: null,
        created_at: "",
        updated_at: "",
        workspace_name: "Acme",
        assigned: false,
        workspace_member: false,
      }],
    });
    renderPage();
    await screen.findByText("Alice");
    fireEvent.click(screen.getByRole("button", { name: "Edit Alice" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Runtime allocation" }));
    fireEvent.click(screen.getByRole("switch", { name: "Admin runtime" }));
    fireEvent.change(screen.getByLabelText("Workspace token limit for Admin runtime"), {
      target: { value: "400" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save runtime allocation" }));
    await waitFor(() => {
      expect(api.updateInstanceUserRuntimeAccess).toHaveBeenCalledWith("u1", "runtime-1", true, 400);
    });
  });

  it("shows a direct searchable runtime list", async () => {
    api.getInstanceUserAccess.mockResolvedValue({
      user_id: "u1",
      workspaces: [],
      runtimes: [
        {
          id: "runtime-1",
          workspace_id: "ws-1",
          daemon_id: "daemon-1",
          name: "Admin runtime",
          custom_name: null,
          runtime_mode: "local",
          provider: "codex",
          launch_header: "",
          status: "online",
          device_info: "",
          metadata: {},
          owner_id: "admin-user",
          visibility: "private",
          shared_with: [],
          profile_id: null,
          max_concurrent_tasks: null,
          last_seen_at: null,
          created_at: "",
          updated_at: "",
          workspace_name: "Acme",
          assigned: false,
          workspace_member: true,
          token_quota: { limit: null, used: 0 },
        },
        {
          id: "runtime-2",
          workspace_id: "ws-2",
          daemon_id: "daemon-2",
          name: "OpenCode desktop",
          custom_name: null,
          runtime_mode: "local",
          provider: "opencode",
          launch_header: "",
          status: "online",
          device_info: "",
          metadata: {},
          owner_id: "owner-2",
          visibility: "private",
          shared_with: [],
          profile_id: null,
          max_concurrent_tasks: null,
          last_seen_at: null,
          created_at: "",
          updated_at: "",
          workspace_name: "LifeProject",
          assigned: true,
          workspace_member: true,
          token_quota: { limit: null, used: 0 },
        },
      ],
    });
    renderPage();
    await screen.findByText("Alice");
    fireEvent.click(screen.getByRole("button", { name: "Edit Alice" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Runtime allocation" }));

    expect(await screen.findByText("Admin runtime")).toBeInTheDocument();
    expect(screen.getByText("1 of 2 assigned")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", {
      name: "Search runtimes, providers, or workspaces",
    }), { target: { value: "life" } });
    expect(screen.getByText("OpenCode desktop")).toBeInTheDocument();
    expect(screen.queryByText("Admin runtime")).not.toBeInTheDocument();
  });
});
