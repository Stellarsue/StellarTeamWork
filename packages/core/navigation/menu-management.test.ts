// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  accountMenuConfigFromSettings,
  defaultAccountMenuConfig,
  SETTINGS_MENU_GROUPS,
  withAccountMenuConfig,
} from "./menu-management";

describe("account menu management", () => {
  it("keeps every menu visible when no account configuration exists", () => {
    const config = accountMenuConfigFromSettings({}, "user-1");

    expect(Object.values(config.rail).every(Boolean)).toBe(true);
    expect(Object.values(config.settingsGroups).every(Boolean)).toBe(true);
  });

  it("reads only the selected account and falls back per unknown value", () => {
    const config = accountMenuConfigFromSettings(
      {
        menu_management: {
          accounts: {
            "user-1": {
              rail: { chat: false, unknown: false },
              settingsGroups: { connections: false, personal: "invalid" },
            },
            "user-2": { rail: { work: false } },
          },
        },
      },
      "user-1",
    );

    expect(config.rail.chat).toBe(false);
    expect(config.rail.work).toBe(true);
    expect(config.settingsGroups.connections).toBe(false);
    expect(config.settingsGroups.personal).toBe(true);
  });

  it("updates one account without dropping unrelated workspace settings", () => {
    const config = defaultAccountMenuConfig();
    config.rail.docs = false;
    config.settingsGroups.tools = false;
    const next = withAccountMenuConfig(
      { github_enabled: true, menu_management: { revision: 2 } },
      "user-1",
      config,
    );

    expect(next.github_enabled).toBe(true);
    expect((next.menu_management as Record<string, unknown>).revision).toBe(2);
    expect(
      accountMenuConfigFromSettings(next, "user-1").rail.docs,
    ).toBe(false);
    expect(
      accountMenuConfigFromSettings(next, "user-1").settingsGroups.tools,
    ).toBe(false);
    expect(SETTINGS_MENU_GROUPS).toContain("connections");
  });
});
