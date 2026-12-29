import { describe, expect, it } from "vitest";
import type { ProjectGitCommit } from "@multica/core/types";
import { buildGitGraph } from "./project-git-graph";

function commit(sha: string, parentShas: string[] = []): ProjectGitCommit {
  return {
    sha,
    short_sha: sha.slice(0, 7),
    parent_shas: parentShas,
    message: sha,
    author_name: "Test author",
    authored_at: null,
    url: null,
  };
}

describe("buildGitGraph", () => {
  it("keeps a linear history on one colored lane", () => {
    const graph = buildGitGraph([
      commit("head", ["middle"]),
      commit("middle", ["root"]),
      commit("root"),
    ]);

    expect(graph.laneCount).toBe(1);
    expect(graph.rows.map((row) => row.lane)).toEqual([0, 0, 0]);
    expect(graph.rows[0]?.outgoing).toEqual([
      { fromLane: 0, toLane: 0, colorIndex: 0 },
    ]);
  });

  it("opens a colored lane for the second parent of a merge", () => {
    const graph = buildGitGraph([
      commit("merge", ["main", "feature"]),
      commit("main", ["root"]),
      commit("feature", ["feature-root"]),
      commit("feature-root"),
    ]);

    expect(graph.laneCount).toBe(2);
    expect(graph.rows[0]?.outgoing).toEqual([
      { fromLane: 0, toLane: 0, colorIndex: 0 },
      { fromLane: 0, toLane: 1, colorIndex: 1 },
    ]);
    expect(graph.rows[2]?.lane).toBe(1);
    expect(graph.rows[2]?.outgoing[0]?.toLane).toBe(1);
  });

  it("deduplicates a parent lane when a merge joins an active branch", () => {
    const graph = buildGitGraph([
      commit("merge", ["main", "feature"]),
      commit("feature", ["root"]),
      commit("main", ["root"]),
      commit("root"),
    ]);

    expect(graph.rows[2]?.passthrough).toEqual([
      { fromLane: 1, toLane: 0, colorIndex: 1 },
    ]);
    expect(graph.laneCount).toBe(2);
    expect(graph.rows[3]?.lane).toBe(0);
  });
});
