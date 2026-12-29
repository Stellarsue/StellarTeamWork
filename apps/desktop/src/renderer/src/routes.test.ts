import type { RouteObject } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { parseTabSubject } from "@multica/core/paths";
import { appRoutes } from "./routes";

function collect(routes: RouteObject[]): RouteObject[] {
  return routes.flatMap((route) => [route, ...collect(route.children ?? [])]);
}

const workspaceRoute = collect(appRoutes).find(
  (route) => route.path === ":workspaceSlug",
);
const workspacePaths = (workspaceRoute?.children ?? [])
  .map((route) => route.path)
  .filter((path): path is string => !!path);

// Keep the desktop route table in lockstep with the workspace pages exposed by
// apps/web. Desktop may add platform-only routes, but every Web workspace page
// must still have a desktop destination.
const WEB_WORKSPACE_PATHS = [
  "accounting",
  "agents/:id",
  "agents/new/ai/:sessionId",
  "agents/new/done/:agentId",
  "agents/new/manual",
  "agents/new",
  "agents",
  "apps/:slug",
  "apps",
  "autopilots/:id",
  "autopilots",
  "chat",
  "docs/:id/history",
  "docs/:id",
  "docs/folders/:id",
  "docs",
  "inbox",
  "issues/:id/deliverables/:name",
  "issues/:id",
  "issues",
  "members/:id",
  "my-issues",
  "projects/:id",
  "projects",
  "runtimes/:id/runtime/:runtimeId",
  "runtimes/:id",
  "runtimes",
  "settings",
  "skills/:id",
  "skills",
  "squads/:id",
  "squads",
  "usage",
  "views",
] as const;

describe("appRoutes titles", () => {
  it("carries no route-level titles", () => {
    for (const route of collect(appRoutes)) {
      expect(route.handle, route.path ?? "(index)").toBeUndefined();
    }
  });

  it.each(workspacePaths)("resolves /:slug/%s to a localized tab subject", (path) => {
    const url = `/acme/${path.replace(/:[A-Za-z]+/g, "x1")}`;
    expect(parseTabSubject(url).kind).not.toBe("unknown");
  });

  it("finds the workspace routes", () => {
    expect(workspacePaths.length).toBeGreaterThan(20);
    expect(workspacePaths).toContain("local-codex");
  });

  it("keeps every Web workspace page available on desktop", () => {
    for (const path of WEB_WORKSPACE_PATHS) {
      expect(workspacePaths, path).toContain(path);
    }
  });
});
