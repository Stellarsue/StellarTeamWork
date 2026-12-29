// @vitest-environment jsdom

import { describe, expect, it, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
  LocalDirectoryResourceRef,
  ProjectResource,
} from "@multica/core/types";
import { renderWithI18n } from "../../test/i18n";

const mocks = vi.hoisted(() => ({
  readLocalGitHistory: vi.fn(),
  updateResource: vi.fn(),
}));

vi.mock("../../platform", () => ({
  readLocalGitHistory: mocks.readLocalGitHistory,
}));

vi.mock("@multica/core/hooks", () => ({
  useWorkspaceId: () => "workspace-1",
}));

vi.mock("@multica/core/projects", () => ({
  useUpdateProjectResource: () => ({ mutateAsync: mocks.updateResource }),
}));

import { ProjectGitHistorySection } from "./project-git-history";

const CACHED_COMMIT = {
  sha: "abc123456789",
  short_sha: "abc1234",
  parent_shas: [],
  message: "Cached local commit",
  author_name: "Test author",
  authored_at: null,
  url: null,
};

type LocalResource = ProjectResource & {
  resource_type: "local_directory";
  resource_ref: LocalDirectoryResourceRef;
};

function localResource(
  gitHistory: LocalDirectoryResourceRef = {
    local_path: "/Users/dev/work/project",
    daemon_id: "daemon-1",
  },
): LocalResource {
  return {
    id: "resource-1",
    project_id: "project-1",
    workspace_id: "workspace-1",
    resource_type: "local_directory",
    resource_ref: gitHistory,
    label: "Project",
    position: 0,
    created_at: "2026-08-18T00:00:00Z",
    created_by: "user-1",
  };
}

function renderHistory(resource: LocalResource, readOnly = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderWithI18n(
    <QueryClientProvider client={queryClient}>
      <ProjectGitHistorySection
        resource={resource}
        readOnly={readOnly}
      />
    </QueryClientProvider>,
  );
}

describe("ProjectGitHistorySection", () => {
  beforeEach(() => {
    mocks.readLocalGitHistory.mockReset();
    mocks.updateResource.mockReset().mockResolvedValue({});
  });

  it("renders the desktop snapshot when opened in the web app", async () => {
    mocks.readLocalGitHistory.mockResolvedValue({
      ok: false,
      commits: [],
      reason: "unsupported",
    });

    renderHistory(
      localResource({
        local_path: "/Users/dev/work/project",
        daemon_id: "daemon-1",
        git_history: [CACHED_COMMIT],
      }),
      true,
    );

    expect(await screen.findByText("Cached local commit")).toBeInTheDocument();
    expect(mocks.readLocalGitHistory).toHaveBeenCalledWith(
      "/Users/dev/work/project",
      8,
    );
    expect(mocks.updateResource).not.toHaveBeenCalled();
  });

  it("syncs a fresh desktop history snapshot for web clients", async () => {
    const freshCommit = { ...CACHED_COMMIT, message: "Fresh local commit" };
    mocks.readLocalGitHistory.mockResolvedValue({
      ok: true,
      commits: [freshCommit],
    });

    renderHistory(localResource());

    expect(await screen.findByText("Fresh local commit")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.updateResource).toHaveBeenCalledWith({
        resourceId: "resource-1",
        data: {
          resource_ref: {
            local_path: "/Users/dev/work/project",
            daemon_id: "daemon-1",
            git_history: [freshCommit],
          },
        },
      }),
    );
  });
});
