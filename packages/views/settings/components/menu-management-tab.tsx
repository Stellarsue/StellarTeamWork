"use client";

import { useEffect, useMemo, useState } from "react";
import { RotateCcw, Save } from "@multica/ui/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  accountMenuConfigFromSettings,
  defaultAccountMenuConfig,
  SETTINGS_MENU_GROUPS,
  withAccountMenuConfig,
  type AccountMenuConfig,
  type SettingsMenuGroupId,
} from "@multica/core/navigation";
import { RAIL_SPACES, type RailSpaceId } from "@multica/core/paths";
import { api } from "@multica/core/api";
import { memberListOptions, workspaceKeys } from "@multica/core/workspace/queries";
import type { MemberWithUser, Workspace } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Switch } from "@multica/ui/components/ui/switch";
import { cn } from "@multica/ui/lib/utils";
import { toast } from "sonner";
import { useCurrentWorkspace } from "@multica/core/paths";
import { useT } from "../../i18n";
import { ActorAvatar } from "../../common/actor-avatar";
import { resolvePublicFileUrl } from "@multica/core/workspace/avatar-url";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsTab,
} from "./settings-layout";

const RAIL_LABEL_KEYS: Record<RailSpaceId, "work" | "docs" | "team" | "chat" | "autopilots" | "accounting"> = {
  work: "work",
  docs: "docs",
  team: "team",
  chat: "chat",
  autopilots: "autopilots",
  accounting: "accounting",
};

const GROUP_LABEL_KEYS: Record<
  SettingsMenuGroupId,
  "personal" | "workspace" | "issues" | "connections" | "tools" | "rag" | "user_management" | "device"
> = {
  personal: "personal",
  workspace: "workspace",
  issues: "issues",
  connections: "connections",
  tools: "tools",
  rag: "rag",
  account: "user_management",
  device: "device",
};

function copyConfig(config: AccountMenuConfig): AccountMenuConfig {
  return {
    rail: { ...config.rail },
    settingsGroups: { ...config.settingsGroups },
  };
}

function configEqual(left: AccountMenuConfig, right: AccountMenuConfig) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function displayMemberName(member: MemberWithUser) {
  return member.name?.trim() || member.email;
}

export function MenuManagementTab() {
  const { t } = useT("settings");
  const { t: tLayout } = useT("layout");
  const workspace = useCurrentWorkspace();
  const workspaceId = workspace?.id ?? "";
  const membersQuery = useQuery({
    ...memberListOptions(workspaceId),
    enabled: !!workspaceId,
  });
  const members = useMemo(() => membersQuery.data ?? [], [membersQuery.data]);
  const queryClient = useQueryClient();
  const [selectedUserId, setSelectedUserId] = useState("");
  const [draft, setDraft] = useState<AccountMenuConfig>(() => defaultAccountMenuConfig());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!members.length) return;
    setSelectedUserId((current) =>
      members.some((member) => member.user_id === current) ? current : members[0]!.user_id,
    );
  }, [members]);

  useEffect(() => {
    if (!selectedUserId) return;
    setDraft(copyConfig(accountMenuConfigFromSettings(workspace?.settings, selectedUserId)));
  }, [selectedUserId, workspace?.settings]);

  const selectedMember = members.find((member) => member.user_id === selectedUserId);
  const saved = useMemo(
    () => accountMenuConfigFromSettings(workspace?.settings, selectedUserId),
    [selectedUserId, workspace?.settings],
  );
  const dirty = !!selectedUserId && !configEqual(saved, draft);

  const updateRail = (id: RailSpaceId, enabled: boolean) => {
    setDraft((current) => ({
      ...current,
      rail: { ...current.rail, [id]: enabled },
    }));
  };

  const updateGroup = (id: SettingsMenuGroupId, enabled: boolean) => {
    setDraft((current) => ({
      ...current,
      settingsGroups: { ...current.settingsGroups, [id]: enabled },
    }));
  };

  const save = async () => {
    if (!workspace || !selectedUserId || saving || !dirty) return;
    setSaving(true);
    try {
      const settings = withAccountMenuConfig(workspace.settings, selectedUserId, draft);
      const updated = await api.updateWorkspace(workspace.id, { settings });
      queryClient.setQueryData<Workspace[]>(workspaceKeys.list(), (current) =>
        current?.map((item) => (item.id === updated.id ? updated : item)),
      );
      setDraft(copyConfig(accountMenuConfigFromSettings(updated.settings, selectedUserId)));
      toast.success(t(($) => $.menu_management.saved));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t(($) => $.menu_management.save_failed));
    } finally {
      setSaving(false);
    }
  };

  const reset = () => setDraft(defaultAccountMenuConfig());

  return (
    <SettingsTab
      title={t(($) => $.menu_management.title)}
      description={t(($) => $.menu_management.description)}
      scope="workspace"
      actions={
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" onClick={reset} disabled={!dirty || saving}>
            <RotateCcw className="size-4" aria-hidden="true" />
            {t(($) => $.menu_management.reset)}
          </Button>
          <Button type="button" onClick={() => void save()} disabled={!dirty || saving || !selectedUserId}>
            <Save className="size-4" aria-hidden="true" />
            {saving ? t(($) => $.menu_management.saving) : t(($) => $.menu_management.save)}
          </Button>
        </div>
      }
    >
      <SettingsSection
        title={t(($) => $.menu_management.account_section)}
        description={t(($) => $.menu_management.account_description)}
        anchor="account"
      >
        <SettingsCard>
          <SettingsRow label={t(($) => $.menu_management.account_label)} size="select">
            <select
              aria-label={t(($) => $.menu_management.account_label)}
              value={selectedUserId}
              onChange={(event) => setSelectedUserId(event.target.value)}
              disabled={membersQuery.isLoading || members.length === 0}
              className="h-9 w-full rounded-input border border-input bg-transparent px-2.5 text-body outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {members.length === 0 ? (
                <option value="">{t(($) => $.menu_management.no_accounts)}</option>
              ) : (
                members.map((member) => (
                  <option key={member.user_id} value={member.user_id}>
                    {displayMemberName(member)}
                  </option>
                ))
              )}
            </select>
          </SettingsRow>
          {selectedMember ? (
            <div className="flex items-center gap-3 border-t border-surface-border px-4 py-3">
              <ActorAvatar
                actorType="member"
                actorId={selectedMember.user_id}
                name={displayMemberName(selectedMember)}
                avatarUrl={resolvePublicFileUrl(selectedMember.avatar_url)}
                size="sm"
              />
              <div className="min-w-0">
                <p className="truncate text-body font-medium">{displayMemberName(selectedMember)}</p>
                <p className="truncate text-caption text-muted-foreground">{selectedMember.email}</p>
              </div>
            </div>
          ) : null}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={t(($) => $.menu_management.rail_section)}
        description={t(($) => $.menu_management.rail_description)}
        anchor="rail"
      >
        <SettingsCard>
          {RAIL_SPACES.map((id) => (
            <SettingsRow
              key={id}
              label={tLayout(($) => $.rail[RAIL_LABEL_KEYS[id]])}
              description={t(($) => $.menu_management.available_description)}
            >
              <Switch
                checked={draft.rail[id]}
                onCheckedChange={(checked) => updateRail(id, checked === true)}
                aria-label={tLayout(($) => $.rail[RAIL_LABEL_KEYS[id]])}
              />
            </SettingsRow>
          ))}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={t(($) => $.menu_management.settings_section)}
        description={t(($) => $.menu_management.settings_description)}
        anchor="settings-groups"
      >
        <SettingsCard>
          {SETTINGS_MENU_GROUPS.map((id) => (
            <SettingsRow
              key={id}
              label={t(($) => $.page.groups[GROUP_LABEL_KEYS[id]])}
              description={t(($) => $.menu_management.available_description)}
            >
              <Switch
                checked={
                  id === "account" &&
                  (selectedMember?.role === "owner" || selectedMember?.role === "admin")
                    ? true
                    : draft.settingsGroups[id]
                }
                onCheckedChange={(checked) => updateGroup(id, checked === true)}
                aria-label={t(($) => $.page.groups[GROUP_LABEL_KEYS[id]])}
                disabled={
                  id === "account" &&
                  (selectedMember?.role === "owner" || selectedMember?.role === "admin")
                }
              />
            </SettingsRow>
          ))}
        </SettingsCard>
      </SettingsSection>

      <p className={cn("text-caption leading-5 text-muted-foreground")}>{t(($) => $.menu_management.workspace_note)}</p>
    </SettingsTab>
  );
}
