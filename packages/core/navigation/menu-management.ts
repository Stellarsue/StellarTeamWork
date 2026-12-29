import { RAIL_SPACES, type RailSpaceId } from "../paths/spaces";

/** The settings groups that can be hidden from an account's settings menu. */
export const SETTINGS_MENU_GROUPS = [
  "personal",
  "workspace",
  "issues",
  "connections",
  "tools",
  "rag",
  "account",
  "device",
] as const;

export type SettingsMenuGroupId = (typeof SETTINGS_MENU_GROUPS)[number];

export interface AccountMenuConfig {
  rail: Record<RailSpaceId, boolean>;
  settingsGroups: Record<SettingsMenuGroupId, boolean>;
}

const MENU_SETTINGS_KEY = "menu_management";

function allEnabled<const T extends readonly string[]>(ids: T): Record<T[number], boolean> {
  return Object.fromEntries(ids.map((id) => [id, true])) as Record<T[number], boolean>;
}

export function defaultAccountMenuConfig(): AccountMenuConfig {
  return {
    rail: allEnabled(RAIL_SPACES),
    settingsGroups: allEnabled(SETTINGS_MENU_GROUPS),
  };
}

function readEnabledMap<const T extends readonly string[]>(
  value: unknown,
  ids: T,
): Record<T[number], boolean> {
  const defaults = allEnabled(ids);
  if (!value || typeof value !== "object" || Array.isArray(value)) return defaults;
  const input = value as Record<string, unknown>;
  for (const id of ids) {
    const key = id as T[number];
    if (typeof input[key] === "boolean") defaults[key] = input[key] as boolean;
  }
  return defaults;
}

/**
 * Reads an account's menu settings from the workspace settings JSON. Unknown
 * or malformed values fall back to the default-visible menu so an older or
 * partially migrated workspace never loses its navigation.
 */
export function accountMenuConfigFromSettings(
  settings: unknown,
  userId: string | null | undefined,
): AccountMenuConfig {
  const defaults = defaultAccountMenuConfig();
  if (!userId || !settings || typeof settings !== "object" || Array.isArray(settings)) {
    return defaults;
  }
  const menuManagement = (settings as Record<string, unknown>)[MENU_SETTINGS_KEY];
  if (!menuManagement || typeof menuManagement !== "object" || Array.isArray(menuManagement)) {
    return defaults;
  }
  const accounts = (menuManagement as Record<string, unknown>).accounts;
  if (!accounts || typeof accounts !== "object" || Array.isArray(accounts)) return defaults;
  const account = (accounts as Record<string, unknown>)[userId];
  if (!account || typeof account !== "object" || Array.isArray(account)) return defaults;
  const raw = account as Record<string, unknown>;
  return {
    rail: readEnabledMap(raw.rail, RAIL_SPACES),
    settingsGroups: readEnabledMap(raw.settingsGroups, SETTINGS_MENU_GROUPS),
  };
}

/** Returns a new settings object while preserving every unrelated workspace setting. */
export function withAccountMenuConfig(
  settings: Record<string, unknown> | null | undefined,
  userId: string,
  config: AccountMenuConfig,
): Record<string, unknown> {
  const current = settings && typeof settings === "object" ? settings : {};
  const existingMenu = current[MENU_SETTINGS_KEY];
  const existingAccounts =
    existingMenu && typeof existingMenu === "object" && !Array.isArray(existingMenu)
      ? (existingMenu as Record<string, unknown>).accounts
      : undefined;
  const accounts =
    existingAccounts && typeof existingAccounts === "object" && !Array.isArray(existingAccounts)
      ? existingAccounts as Record<string, unknown>
      : {};
  return {
    ...current,
    [MENU_SETTINGS_KEY]: {
      ...(existingMenu && typeof existingMenu === "object" && !Array.isArray(existingMenu)
        ? existingMenu
        : {}),
      accounts: {
        ...accounts,
        [userId]: {
          rail: { ...config.rail },
          settingsGroups: { ...config.settingsGroups },
        },
      },
    },
  };
}

export function isRailSpaceEnabled(config: AccountMenuConfig, space: RailSpaceId): boolean {
  return config.rail[space] !== false;
}

export function isSettingsGroupEnabled(config: AccountMenuConfig, group: SettingsMenuGroupId): boolean {
  return config.settingsGroups[group] !== false;
}
