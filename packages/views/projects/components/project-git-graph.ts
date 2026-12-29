import type { ProjectGitCommit } from "@multica/core/types";

export const GIT_GRAPH_ROW_HEIGHT = 56;
export const GIT_GRAPH_LANE_WIDTH = 16;
export const GIT_GRAPH_X_OFFSET = 10;

const GIT_GRAPH_COLOR_COUNT = 5;

export interface GitGraphLane {
  sha: string;
  colorIndex: number;
}

export interface GitGraphEdge {
  fromLane: number;
  toLane: number;
  colorIndex: number;
}

export interface GitGraphRow {
  commit: ProjectGitCommit;
  lane: number;
  colorIndex: number;
  passthrough: GitGraphEdge[];
  outgoing: GitGraphEdge[];
  maxLane: number;
}

export interface GitGraphLayout {
  rows: GitGraphRow[];
  laneCount: number;
}

function nextColorIndex(cursor: { value: number }): number {
  const color = cursor.value % GIT_GRAPH_COLOR_COUNT;
  cursor.value += 1;
  return color;
}

function uniqueParentShas(commit: ProjectGitCommit): string[] {
  return Array.from(new Set(commit.parent_shas.filter(Boolean)));
}

/**
 * Builds the lane transitions for a newest-first commit list. Each row keeps
 * parent lanes alive until the corresponding commit appears in the list, so a
 * merge renders as a colored fork that later joins the main lane.
 */
export function buildGitGraph(commits: ProjectGitCommit[]): GitGraphLayout {
  const rows: GitGraphRow[] = [];
  const colorCursor = { value: 0 };
  let lanes: GitGraphLane[] = [];

  for (const commit of commits) {
    const before = lanes.map((lane) => ({ ...lane }));
    let currentLane = before.findIndex((lane) => lane.sha === commit.sha);

    if (currentLane < 0) {
      currentLane = before.length;
      before.push({
        sha: commit.sha,
        colorIndex: nextColorIndex(colorCursor),
      });
    }

    const current = before[currentLane]!;
    const parentShas = uniqueParentShas(commit);
    const parentLanes = parentShas.map((sha, parentIndex) => {
      const existing = before.find(
        (lane, laneIndex) => laneIndex !== currentLane && lane.sha === sha,
      );
      if (existing) return existing;
      return {
        sha,
        colorIndex: parentIndex === 0 ? current.colorIndex : nextColorIndex(colorCursor),
      };
    });

    const candidateAfter = [
      ...before.slice(0, currentLane),
      ...parentLanes,
      ...before.slice(currentLane + 1),
    ];
    const after: GitGraphLane[] = [];
    const seen = new Set<string>();
    for (const lane of candidateAfter) {
      if (seen.has(lane.sha)) continue;
      seen.add(lane.sha);
      after.push(lane);
    }

    const passthrough = before.flatMap((lane, laneIndex) => {
      if (laneIndex === currentLane) return [];
      const toLane = after.findIndex((nextLane) => nextLane.sha === lane.sha);
      return toLane < 0
        ? []
        : [{ fromLane: laneIndex, toLane, colorIndex: lane.colorIndex }];
    });
    const outgoing = parentLanes.flatMap((parent) => {
      const toLane = after.findIndex((lane) => lane.sha === parent.sha);
      return toLane < 0
        ? []
        : [{ fromLane: currentLane, toLane, colorIndex: parent.colorIndex }];
    });

    rows.push({
      commit,
      lane: currentLane,
      colorIndex: current.colorIndex,
      passthrough,
      outgoing,
      maxLane: Math.max(
        currentLane,
        before.length - 1,
        after.length - 1,
        ...passthrough.flatMap((edge) => [edge.fromLane, edge.toLane]),
        ...outgoing.flatMap((edge) => [edge.fromLane, edge.toLane]),
      ),
    });
    lanes = after;
  }

  return {
    rows,
    laneCount: Math.max(1, ...rows.map((row) => row.maxLane + 1)),
  };
}
