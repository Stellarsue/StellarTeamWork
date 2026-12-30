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
});
