// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  localCodexThreadHref,
  resolveLocalCodexGatewayUrl,
  type LocalCodexThread,
} from "./local-codex-projects";

describe("local Codex Gateway URL", () => {
  it("uses the local Web origin for the localhost rewrite", () => {
    expect(resolveLocalCodexGatewayUrl(undefined, "http://localhost:3000")).toBe("http://localhost:3000");
    expect(resolveLocalCodexGatewayUrl(undefined, "http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
  });

  it("keeps remote pages pointed at the loopback Gateway", () => {
    expect(resolveLocalCodexGatewayUrl(undefined, "http://43.143.209.246:6018")).toBe(
      "http://127.0.0.1:47362",
    );
  });

  it("honors an explicitly configured Gateway", () => {
    expect(resolveLocalCodexGatewayUrl(" http://127.0.0.1:48000/// ", "http://localhost:3000")).toBe(
      "http://127.0.0.1:48000",
    );
  });
});

describe("localCodexThreadHref", () => {
  it("keeps the web route by default and accepts the desktop workspace route", () => {
    const thread: LocalCodexThread = {
      id: "thread 1",
      project: "project/1",
      title: "Thread",
      updated: null,
      archived: false,
      model: null,
      branch: null,
    };
    expect(localCodexThreadHref(thread)).toBe(
      "/auth/local-codex/#thread=thread+1&project=project%2F1",
    );
    expect(localCodexThreadHref(thread, "/acme/local-codex")).toBe(
      "/acme/local-codex/#thread=thread+1&project=project%2F1",
    );
  });
});
