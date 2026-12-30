// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { NavigationProvider, type NavigationAdapter } from "../navigation";
import { renderWithI18n } from "../test/i18n";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  member: null as null | {
    user_id: string;
    role: "owner" | "admin" | "member" | "guest";
    token_quota?: { limit: number | null; used: number };
  },
}));

vi.mock("@multica/core/permissions", () => ({
  useCurrentMember: () => ({
    userId: mocks.member?.user_id ?? null,
    role: mocks.member?.role ?? null,
    member: mocks.member,
    isLoading: false,
  }),
}));

vi.mock("@multica/core/paths", () => ({
  useWorkspacePaths: () => ({ settings: () => "/acme/settings" }),
}));

import { AccountTokenQuotaStatus } from "./account-token-quota-status";

function renderStatus() {
  const nav: NavigationAdapter = {
    push: mocks.push,
    replace: vi.fn(),
    back: vi.fn(),
    pathname: "/acme/issues",
    searchParams: new URLSearchParams(),
    hash: "",
    getShareableUrl: (path) => path,
  };
  return renderWithI18n(
    <NavigationProvider value={nav}>
      <AccountTokenQuotaStatus wsId="ws-1" />
    </NavigationProvider>,
  );
}

beforeEach(() => {
  mocks.push.mockReset();
  mocks.member = {
    user_id: "user-me",
    role: "member",
    token_quota: { limit: 1000, used: 250 },
  };
});

afterEach(() => {
  cleanup();
});

describe("AccountTokenQuotaStatus", () => {
  it("shows the signed-in account's remaining tokens and its breakdown", async () => {
    renderStatus();
    const trigger = screen.getByRole("button", { name: "Account token quota" });
    expect(trigger).toHaveTextContent("750 tokens left");

    fireEvent.click(trigger);
    expect(await screen.findByText("Cumulative across this workspace.")).toBeInTheDocument();
    expect(screen.getByText("1K")).toBeInTheDocument();
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "75");

    fireEvent.click(screen.getByRole("button", { name: "Manage runtime access & quotas" }));
    expect(mocks.push).toHaveBeenCalledWith("/acme/settings?tab=runtime-access");
  });

  it("labels an uncapped account as unlimited", async () => {
    mocks.member = {
      user_id: "user-me",
      role: "admin",
      token_quota: { limit: null, used: 80 },
    };
    renderStatus();
    const trigger = screen.getByRole("button", { name: "Account token quota" });
    expect(trigger).toHaveTextContent("No token limit");

    fireEvent.click(trigger);
    expect(await screen.findByText("Cumulative across this workspace.")).toBeInTheDocument();
    expect(screen.getAllByText("Unlimited").length).toBeGreaterThan(0);
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });

  it("renders nothing without a quota or for a guest", () => {
    mocks.member = { user_id: "user-me", role: "member" };
    const { container, unmount } = renderStatus();
    expect(container).toBeEmptyDOMElement();
    unmount();

    mocks.member = {
      user_id: "user-me",
      role: "guest",
      token_quota: { limit: 100, used: 0 },
    };
    expect(renderStatus().container).toBeEmptyDOMElement();
  });
});
