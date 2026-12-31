"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ban, CheckCircle2, Loader2, Pencil, Plus, RotateCcw, Save, Search, Shield, Trash2, UserRound } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Label } from "@multica/ui/components/ui/label";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { Switch } from "@multica/ui/components/ui/switch";
import { Textarea } from "@multica/ui/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@multica/ui/components/ui/alert-dialog";
import { api } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { runtimeDisplayLabel } from "@multica/core/runtimes";
import { parseTokenLimitInput, remainingAccountTokens } from "@multica/core/workspace";
import { workspaceKeys } from "@multica/core/workspace/queries";
import {
  accountMenuConfigFromSettings,
  defaultAccountMenuConfig,
  SETTINGS_MENU_GROUPS,
  type AccountMenuConfig,
  type SettingsMenuGroupId,
} from "@multica/core/navigation";
import { RAIL_SPACES, type RailSpaceId } from "@multica/core/paths";
import type { InstanceUser, InstanceUserAccess } from "@multica/core/types";
import { ActorAvatar } from "../../common/actor-avatar";
import { useT } from "../../i18n";
import { formatTokens } from "../../runtimes/utils";
import { SettingsCard, SettingsSection, SettingsTab } from "./settings-layout";

const instanceUserKeys = {
  all: ["instance", "users"] as const,
};

const instanceAdminKeys = {
  all: ["instance", "admins"] as const,
};

const instanceUserAccessKeys = {
  detail: (userId: string) => ["instance", "user-access", userId] as const,
};

const RAIL_LABEL_KEYS: Record<RailSpaceId, "work" | "docs" | "team" | "chat" | "autopilots" | "accounting"> = {
  work: "work",
  docs: "docs",
  team: "team",
  chat: "chat",
  autopilots: "autopilots",
  accounting: "accounting",
};

const GROUP_LABEL_KEYS: Record<SettingsMenuGroupId, "personal" | "workspace" | "issues" | "connections" | "tools" | "rag" | "user_management" | "device"> = {
  personal: "personal",
  workspace: "workspace",
  issues: "issues",
  connections: "connections",
  tools: "tools",
  rag: "rag",
  account: "user_management",
  device: "device",
};

function menuConfigForAccess(access: InstanceUserAccess, userId: string, workspaceId: string): AccountMenuConfig {
  const workspace = access.workspaces.find((item) => item.id === workspaceId);
  if (!workspace) return defaultAccountMenuConfig();
  return accountMenuConfigFromSettings(
    { menu_management: { accounts: { [userId]: workspace.menu } } },
    userId,
  );
}

function menuConfigEqual(left: AccountMenuConfig, right: AccountMenuConfig) {
  return JSON.stringify(left) === JSON.stringify(right);
}

interface RuntimeAssignmentDraft {
  assigned: boolean;
  tokenLimit: string;
}

function parseAdminEmails(value: string) {
  return Array.from(new Set(
    value
      .split(/[\n,]+/)
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  ));
}

export function InstanceUserManagementTab() {
  const { t } = useT("settings");
  const { t: tLayout } = useT("layout");
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  const currentUserId = useAuthStore((state) => state.user?.id ?? null);
  const usersQuery = useQuery({
    queryKey: instanceUserKeys.all,
    queryFn: () => api.listInstanceUsers(),
  });
  const adminsQuery = useQuery({
    queryKey: instanceAdminKeys.all,
    queryFn: () => api.getInstanceAdminSettings(),
  });
  const [search, setSearch] = useState("");
  const [adminEmailsText, setAdminEmailsText] = useState("");
  const [adminsSaving, setAdminsSaving] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<InstanceUser | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InstanceUser | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const [createUsername, setCreateUsername] = useState("");
  const [createPassword, setCreatePassword] = useState("");
  const [createName, setCreateName] = useState("");
  const [createLimit, setCreateLimit] = useState("");
  const [creating, setCreating] = useState(false);

  const [editName, setEditName] = useState("");
  const [editUsername, setEditUsername] = useState("");
  const [editPassword, setEditPassword] = useState("");
  const [editDisabled, setEditDisabled] = useState(false);
  const [editLimit, setEditLimit] = useState("");
  const [saving, setSaving] = useState(false);
  const [editSection, setEditSection] = useState<"profile" | "menus" | "runtimes">("profile");
  const [menuWorkspaceId, setMenuWorkspaceId] = useState("");
  const [menuDraft, setMenuDraft] = useState<AccountMenuConfig>(() => defaultAccountMenuConfig());
  const [menuSaving, setMenuSaving] = useState(false);
  const [runtimeBusyId, setRuntimeBusyId] = useState<string | null>(null);
  const [runtimeDrafts, setRuntimeDrafts] = useState<Record<string, RuntimeAssignmentDraft>>({});
  const [runtimeSearch, setRuntimeSearch] = useState("");

  const accessQuery = useQuery({
    queryKey: editTarget
      ? instanceUserAccessKeys.detail(editTarget.id)
      : instanceUserAccessKeys.detail("none"),
    queryFn: () => api.getInstanceUserAccess(editTarget!.id),
    enabled: Boolean(editTarget),
  });

  useEffect(() => {
    if (adminsQuery.data) {
      setAdminEmailsText(adminsQuery.data.admin_emails.join("\n"));
    }
  }, [adminsQuery.data]);

  const filtered = useMemo(() => {
    const users = usersQuery.data ?? [];
    const needle = search.trim().toLowerCase();
    if (!needle) return users;
    return users.filter((user) =>
      user.name.toLowerCase().includes(needle) ||
      user.email.toLowerCase().includes(needle) ||
      user.memberships.some((membership) =>
        membership.workspace_name.toLowerCase().includes(needle)
      ),
    );
  }, [search, usersQuery.data]);

  const parsedCreateLimit = parseTokenLimitInput(createLimit);
  const parsedEditLimit = parseTokenLimitInput(editLimit);
  const parsedAdminEmails = useMemo(() => parseAdminEmails(adminEmailsText), [adminEmailsText]);
  const savedAdminEmails = adminsQuery.data?.admin_emails ?? [];
  const adminEmailsDirty = parsedAdminEmails.join("\n") !== savedAdminEmails.map((email) => email.trim().toLowerCase()).join("\n");
  const editQuotaTooLow = Boolean(
    editTarget &&
    parsedEditLimit.valid &&
    parsedEditLimit.value !== null &&
    parsedEditLimit.value < editTarget.token_quota.allocated,
  );
  const editLimitChanged = Boolean(
    editTarget &&
    parsedEditLimit.valid &&
    parsedEditLimit.value !== editTarget.token_quota.limit,
  );
  const editProfileChanged = Boolean(
    editTarget &&
    (editName.trim() !== editTarget.name || editUsername.trim().toLowerCase() !== editTarget.email),
  );
  const editDirty = Boolean(
    editTarget &&
    (editProfileChanged ||
      editPassword !== "" ||
      editDisabled !== editTarget.disabled ||
      editLimitChanged),
  );

  const selectedMenuWorkspace = accessQuery.data?.workspaces.find(
    (workspace) => workspace.id === menuWorkspaceId,
  );
  const savedMenuDraft = editTarget && accessQuery.data
    ? menuConfigForAccess(accessQuery.data, editTarget.id, menuWorkspaceId)
    : defaultAccountMenuConfig();
  const menuDirty = Boolean(selectedMenuWorkspace && !menuConfigEqual(savedMenuDraft, menuDraft));

  const runtimeRows = useMemo(() => {
    const runtimes = accessQuery.data?.runtimes ?? [];
    const needle = runtimeSearch.trim().toLocaleLowerCase();
    return runtimes
      .filter((runtime) => {
        if (!needle) return true;
        return [
          runtimeDisplayLabel(runtime),
          runtime.workspace_name,
          runtime.provider,
        ].some((value) => value?.toLocaleLowerCase().includes(needle));
      })
      .sort((left, right) => {
        const labelOrder = runtimeDisplayLabel(left).localeCompare(runtimeDisplayLabel(right));
        return labelOrder || left.workspace_name.localeCompare(right.workspace_name) || left.id.localeCompare(right.id);
      });
  }, [accessQuery.data?.runtimes, runtimeSearch]);

  const runtimeAssignedCount = useMemo(
    () => (accessQuery.data?.runtimes ?? []).filter((runtime) => runtime.assigned).length,
    [accessQuery.data?.runtimes],
  );

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: instanceUserKeys.all });
    if (wsId) {
      await qc.invalidateQueries({ queryKey: workspaceKeys.members(wsId) });
    }
  };

  const saveAdminSettings = async () => {
    if (adminsSaving || !parsedAdminEmails.length || !adminEmailsDirty) return;
    setAdminsSaving(true);
    try {
      const result = await api.updateInstanceAdminSettings(parsedAdminEmails);
      setAdminEmailsText(result.admin_emails.join("\n"));
      qc.setQueryData(instanceAdminKeys.all, result);
      await qc.invalidateQueries({ queryKey: instanceUserKeys.all });
      toast.success(t(($) => $.instance_users.admins_saved));
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(($) => $.instance_users.admins_save_failed),
      );
    } finally {
      setAdminsSaving(false);
    }
  };

  const openCreate = () => {
    setCreateUsername("");
    setCreatePassword("");
    setCreateName("");
    setCreateLimit("");
    setCreateOpen(true);
  };

  const openEdit = (user: InstanceUser) => {
    setEditTarget(user);
    setEditName(user.name);
    setEditUsername(user.email);
    setEditPassword("");
    setEditDisabled(user.disabled);
    setEditLimit(user.token_quota.limit === null ? "" : String(user.token_quota.limit));
    setEditSection("profile");
    setMenuWorkspaceId("");
    setMenuDraft(defaultAccountMenuConfig());
    setRuntimeDrafts({});
    setRuntimeSearch("");
  };

  useEffect(() => {
    const access = accessQuery.data;
    if (!editTarget || !access) return;
    setMenuWorkspaceId((current) =>
      access.workspaces.some((workspace) => workspace.id === current)
        ? current
        : access.workspaces[0]?.id ?? "",
    );
  }, [accessQuery.data, editTarget]);

  useEffect(() => {
    if (!editTarget || !accessQuery.data || !menuWorkspaceId) return;
    setMenuDraft(menuConfigForAccess(accessQuery.data, editTarget.id, menuWorkspaceId));
  }, [accessQuery.data, editTarget, menuWorkspaceId]);

  const isProtectedAccount = (user: InstanceUser) =>
    user.is_instance_admin || user.id === currentUserId;

  const createUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!parsedCreateLimit.valid || creating) return;
    const username = createUsername.trim();
    if (!username || !createPassword) return;
    setCreating(true);
    try {
      await api.createInstanceUser({
        username,
        password: createPassword,
        display_name: createName.trim() || undefined,
        token_limit: parsedCreateLimit.value ?? undefined,
      });
      await refresh();
      setCreateOpen(false);
      toast.success(t(($) => $.instance_users.created));
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(($) => $.instance_users.create_failed),
      );
    } finally {
      setCreating(false);
    }
  };

  const updateUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editTarget || !parsedEditLimit.valid || editQuotaTooLow || saving) return;
    setSaving(true);
    try {
      const data: Parameters<typeof api.updateInstanceUser>[1] = {};
      if (editName.trim() !== editTarget.name) data.name = editName.trim();
      if (
        !editTarget.is_instance_admin &&
        editUsername.trim().toLowerCase() !== editTarget.email
      ) {
        data.username = editUsername.trim().toLowerCase();
      }
      if (editPassword !== "") data.password = editPassword;
      if (editDisabled !== editTarget.disabled) data.disabled = editDisabled;
      if (editLimitChanged) data.token_limit = parsedEditLimit.value;
      await api.updateInstanceUser(editTarget.id, data);
      await refresh();
      setEditTarget(null);
      toast.success(t(($) => $.instance_users.updated));
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(($) => $.instance_users.update_failed),
      );
    } finally {
      setSaving(false);
    }
  };

  const saveMenu = async () => {
    if (!editTarget || !menuWorkspaceId || !menuDirty || menuSaving) return;
    setMenuSaving(true);
    try {
      await api.updateInstanceUserMenu(editTarget.id, menuWorkspaceId, menuDraft);
      await accessQuery.refetch();
      toast.success(t(($) => $.instance_users.menu_saved));
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(($) => $.instance_users.menu_save_failed),
      );
    } finally {
      setMenuSaving(false);
    }
  };

  const runtimeDraftFor = (runtime: InstanceUserAccess["runtimes"][number]): RuntimeAssignmentDraft =>
    runtimeDrafts[runtime.id] ?? {
      assigned: runtime.assigned,
      tokenLimit: runtime.token_quota?.limit == null ? "" : String(runtime.token_quota.limit),
    };

  const runtimeQuotaLimitFor = (runtime: InstanceUserAccess["runtimes"][number]) => {
    if (!editTarget || editTarget.token_quota.limit === null) return null;
    const currentLimit = runtime.token_quota?.limit ?? 0;
    return Math.max(editTarget.token_quota.limit - Math.max(editTarget.token_quota.allocated - currentLimit, 0), 0);
  };

  const saveRuntimeAssignment = async (
    runtime: InstanceUserAccess["runtimes"][number],
    draft: RuntimeAssignmentDraft,
  ) => {
    if (!editTarget || runtimeBusyId) return;
    const parsedLimit = parseTokenLimitInput(draft.tokenLimit);
    const maxLimit = runtimeQuotaLimitFor(runtime);
    if (!parsedLimit.valid || (maxLimit !== null && parsedLimit.value !== null && parsedLimit.value > maxLimit)) return;
    setRuntimeBusyId(runtime.id);
    try {
      const updated = await api.updateInstanceUserRuntimeAccess(
        editTarget.id,
        runtime.id,
        draft.assigned,
        draft.assigned ? parsedLimit.value : undefined,
      );
      qc.setQueryData<InstanceUserAccess>(
        instanceUserAccessKeys.detail(editTarget.id),
        (current) => current
          ? {
              ...current,
              runtimes: current.runtimes.map((runtime) =>
                runtime.id === updated.id ? updated : runtime,
              ),
            }
          : current,
      );
      setRuntimeDrafts((current) => {
        const next = { ...current };
        delete next[runtime.id];
        return next;
      });
      await accessQuery.refetch();
      toast.success(t(($) => $.instance_users.runtime_saved));
    } catch (error) {
      await accessQuery.refetch();
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(($) => $.instance_users.runtime_save_failed),
      );
    } finally {
      setRuntimeBusyId(null);
    }
  };

  const toggleDisabled = async (user: InstanceUser) => {
    if (busyUserId === user.id || isProtectedAccount(user)) return;
    setBusyUserId(user.id);
    try {
      await api.updateInstanceUser(user.id, { disabled: !user.disabled });
      await refresh();
      toast.success(
        user.disabled
          ? t(($) => $.instance_users.enabled_toast)
          : t(($) => $.instance_users.disabled_toast),
      );
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(($) => $.instance_users.status_failed),
      );
    } finally {
      setBusyUserId(null);
    }
  };

  const deleteUser = async () => {
    const user = deleteTarget;
    if (!user || busyUserId === user.id || isProtectedAccount(user)) return;
    setBusyUserId(user.id);
    try {
      await api.deleteInstanceUser(user.id);
      await refresh();
      setDeleteTarget(null);
      toast.success(t(($) => $.instance_users.deleted));
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(($) => $.instance_users.delete_failed),
      );
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <SettingsTab
      title={t(($) => $.instance_users.title)}
      description={t(($) => $.instance_users.description)}
      scope="account"
    >
      <SettingsSection
        title={t(($) => $.instance_users.admins_title)}
        description={t(($) => $.instance_users.admins_description)}
      >
        <SettingsCard>
          <div className="space-y-2 px-4 py-3.5">
            <Label htmlFor="instance-admin-emails">{t(($) => $.instance_users.admins_label)}</Label>
            <Textarea
              id="instance-admin-emails"
              value={adminEmailsText}
              onChange={(event) => setAdminEmailsText(event.target.value)}
              placeholder={t(($) => $.instance_users.admins_placeholder)}
              rows={4}
              disabled={adminsQuery.isLoading || adminsSaving}
              aria-describedby="instance-admin-emails-hint"
            />
            <p id="instance-admin-emails-hint" className="text-caption text-muted-foreground">
              {t(($) => $.instance_users.admins_hint)}
            </p>
          </div>
          <div className="flex justify-end border-t border-surface-border px-4 py-3.5">
            <Button
              type="button"
              onClick={saveAdminSettings}
              disabled={adminsQuery.isLoading || adminsSaving || !parsedAdminEmails.length || !adminEmailsDirty}
            >
              {adminsSaving ? t(($) => $.instance_users.admins_saving) : t(($) => $.instance_users.admins_save)}
            </Button>
          </div>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={t(($) => $.instance_users.section_title)}
        description={t(($) => $.instance_users.section_description)}
      >
        <SettingsCard>
          <div className="flex flex-col gap-2 border-b border-border/60 px-4 py-3 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <UserRound className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t(($) => $.instance_users.search_placeholder)}
                aria-label={t(($) => $.instance_users.search_placeholder)}
                className="h-8"
              />
            </div>
            <Button type="button" size="sm" onClick={openCreate}>
              <Plus className="size-4" aria-hidden="true" />
              {t(($) => $.instance_users.add)}
            </Button>
          </div>
          {usersQuery.isLoading ? (
            <div className="flex items-center gap-2 px-4 py-8 text-caption text-muted-foreground">
              <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              {t(($) => $.instance_users.loading)}
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-4 py-8 text-caption text-muted-foreground">
              {t(($) => $.instance_users.empty)}
            </div>
          ) : (
            filtered.map((user) => {
              const remaining = remainingAccountTokens(user.token_quota.limit, user.token_quota.used);
              const protectedAccount = isProtectedAccount(user);
              const busy = busyUserId === user.id;
              return (
                <div
                  key={user.id}
                  className="flex flex-col gap-3 border-b border-border/50 px-4 py-3 last:border-b-0 md:flex-row md:items-center"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <ActorAvatar
                      actorType="member"
                      actorId={user.id}
                      name={user.name}
                      avatarUrl={user.avatar_url}
                      profileRequiresDirectoryEntry={false}
                      profileLink={false}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <p className="truncate text-body font-medium">{user.name}</p>
                        {user.is_instance_admin ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-micro text-muted-foreground">
                            <Shield className="size-3" aria-hidden="true" />
                            {t(($) => $.instance_users.instance_admin_badge)}
                          </span>
                        ) : null}
                        {user.disabled ? (
                          <span className="rounded-full bg-warning/15 px-2 py-0.5 text-micro text-warning">
                            {t(($) => $.instance_users.disabled_badge)}
                          </span>
                        ) : null}
                      </div>
                      <p className="truncate text-caption text-muted-foreground">{user.email}</p>
                      <p className="mt-1 truncate text-micro text-muted-foreground">
                        {user.memberships.length > 0
                          ? user.memberships.map((membership) =>
                              `${membership.workspace_name} · ${t(($) => $.members.roles[membership.role].label)}`
                            ).join(" / ")
                          : t(($) => $.instance_users.no_workspace)}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-3 md:justify-end">
                    <div className="min-w-32 text-left md:text-right">
                      <p className="text-caption font-medium tabular-nums">
                        {remaining === null
                          ? t(($) => $.instance_users.quota_unlimited)
                          : t(($) => $.instance_users.quota_remaining, {
                              remaining: formatTokens(remaining),
                            })}
                      </p>
                      <p className="text-micro tabular-nums text-muted-foreground">
                        {user.token_quota.limit === null
                          ? t(($) => $.instance_users.quota_unlimited)
                          : t(($) => $.instance_users.quota_limit, {
                              limit: formatTokens(user.token_quota.limit),
                            })}
                        {" · "}
                        {t(($) => $.instance_users.quota_used, {
                          used: formatTokens(user.token_quota.used),
                        })}
                      </p>
                      <p className="text-micro tabular-nums text-muted-foreground">
                        {t(($) => $.instance_users.quota_allocated, {
                          allocated: formatTokens(user.token_quota.allocated),
                        })}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => openEdit(user)}
                        disabled={busy}
                        aria-label={t(($) => $.instance_users.edit, { name: user.name })}
                        title={t(($) => $.instance_users.edit, { name: user.name })}
                      >
                        <Pencil className="size-4" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void toggleDisabled(user)}
                        disabled={busy || protectedAccount}
                        aria-label={
                          user.disabled
                            ? t(($) => $.instance_users.enable, { name: user.name })
                            : t(($) => $.instance_users.disable, { name: user.name })
                        }
                        title={
                          protectedAccount
                            ? user.id === currentUserId
                              ? t(($) => $.instance_users.self_protected)
                              : t(($) => $.instance_users.protected_admin)
                            : user.disabled
                              ? t(($) => $.instance_users.enable, { name: user.name })
                              : t(($) => $.instance_users.disable, { name: user.name })
                        }
                      >
                        {user.disabled
                          ? <CheckCircle2 className="size-4" aria-hidden="true" />
                          : <Ban className="size-4" aria-hidden="true" />}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        onClick={() => setDeleteTarget(user)}
                        disabled={busy || protectedAccount}
                        aria-label={t(($) => $.instance_users.delete, { name: user.name })}
                        title={
                          protectedAccount
                            ? user.id === currentUserId
                              ? t(($) => $.instance_users.self_protected)
                              : t(($) => $.instance_users.protected_admin)
                            : t(($) => $.instance_users.delete, { name: user.name })
                        }
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                    {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                  </div>
                </div>
              );
            })
          )}
        </SettingsCard>
      </SettingsSection>

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!creating) setCreateOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t(($) => $.instance_users.create_title)}</DialogTitle>
            <DialogDescription>{t(($) => $.instance_users.create_description)}</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={(event) => void createUser(event)}>
            <div className="space-y-1.5">
              <Label htmlFor="instance-user-username">
                {t(($) => $.instance_users.username_label)}
              </Label>
              <Input
                id="instance-user-username"
                autoComplete="off"
                value={createUsername}
                onChange={(event) => setCreateUsername(event.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="instance-user-name">
                {t(($) => $.instance_users.display_name_label)}
              </Label>
              <Input
                id="instance-user-name"
                autoComplete="off"
                value={createName}
                onChange={(event) => setCreateName(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="instance-user-password">
                {t(($) => $.instance_users.password_label)}
              </Label>
              <Input
                id="instance-user-password"
                type="password"
                autoComplete="new-password"
                value={createPassword}
                onChange={(event) => setCreatePassword(event.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="instance-user-limit">
                {t(($) => $.instance_users.token_limit_label)}
              </Label>
              <Input
                id="instance-user-limit"
                inputMode="numeric"
                value={createLimit}
                onChange={(event) => setCreateLimit(event.target.value)}
                placeholder={t(($) => $.instance_users.token_limit_placeholder)}
                aria-invalid={!parsedCreateLimit.valid}
              />
              <p className="text-caption leading-5 text-muted-foreground">
                {t(($) => $.instance_users.token_limit_hint)}
              </p>
              {!parsedCreateLimit.valid ? (
                <p role="alert" className="text-caption text-destructive">
                  {t(($) => $.instance_users.invalid_quota)}
                </p>
              ) : null}
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)} disabled={creating}>
                {t(($) => $.instance_users.cancel)}
              </Button>
              <Button
                type="submit"
                disabled={
                  creating ||
                  !createUsername.trim() ||
                  !createPassword ||
                  !parsedCreateLimit.valid
                }
              >
                {creating ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                {creating
                  ? t(($) => $.instance_users.creating)
                  : t(($) => $.instance_users.create)}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(editTarget)}
        onOpenChange={(open) => {
          if (!open && !saving && !menuSaving && !runtimeBusyId) setEditTarget(null);
        }}
      >
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t(($) => $.instance_users.edit_title)}</DialogTitle>
            <DialogDescription>{t(($) => $.instance_users.edit_description)}</DialogDescription>
          </DialogHeader>
          {editTarget ? (
            <div className="space-y-4">
              <div className="flex gap-1 rounded-lg bg-muted/50 p-1" role="tablist" aria-label={t(($) => $.instance_users.edit_title)}>
                {([
                  ["profile", t(($) => $.instance_users.profile_tab)],
                  ["menus", t(($) => $.instance_users.menu_tab)],
                  ["runtimes", t(($) => $.instance_users.runtime_tab)],
                ] as const).map(([section, label]) => (
                  <Button
                    key={section}
                    type="button"
                    size="sm"
                    variant={editSection === section ? "secondary" : "ghost"}
                    className="flex-1"
                    role="tab"
                    aria-selected={editSection === section}
                    onClick={() => setEditSection(section)}
                  >
                    {label}
                  </Button>
                ))}
              </div>

              {editSection === "profile" ? (
                <form className="space-y-4" onSubmit={(event) => void updateUser(event)}>
                  <div className="space-y-1.5">
                    <Label htmlFor="instance-user-edit-name">
                      {t(($) => $.instance_users.display_name_label)}
                    </Label>
                    <Input
                      id="instance-user-edit-name"
                      value={editName}
                      onChange={(event) => setEditName(event.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="instance-user-edit-username">
                      {t(($) => $.instance_users.username_label)}
                    </Label>
                    <Input
                      id="instance-user-edit-username"
                      value={editUsername}
                      disabled={editTarget.is_instance_admin}
                      onChange={(event) => setEditUsername(event.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="instance-user-edit-password">
                      {t(($) => $.instance_users.password_optional)}
                    </Label>
                    <Input
                      id="instance-user-edit-password"
                      type="password"
                      autoComplete="new-password"
                      value={editPassword}
                      onChange={(event) => setEditPassword(event.target.value)}
                      placeholder={t(($) => $.instance_users.password_optional_placeholder)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="instance-user-edit-limit">
                      {t(($) => $.instance_users.token_limit_label)}
                    </Label>
                    <Input
                      id="instance-user-edit-limit"
                      inputMode="numeric"
                      value={editLimit}
                      onChange={(event) => setEditLimit(event.target.value)}
                      placeholder={t(($) => $.instance_users.token_limit_placeholder)}
                      aria-invalid={!parsedEditLimit.valid || editQuotaTooLow}
                    />
                    <p className="text-caption leading-5 text-muted-foreground">
                      {t(($) => $.instance_users.token_limit_hint)}
                    </p>
                    {!parsedEditLimit.valid ? (
                      <p role="alert" className="text-caption text-destructive">
                        {t(($) => $.instance_users.invalid_quota)}
                      </p>
                    ) : editQuotaTooLow ? (
                      <p role="alert" className="text-caption text-destructive">
                        {t(($) => $.instance_users.quota_below_allocated, {
                          allocated: formatTokens(editTarget.token_quota.allocated),
                        })}
                      </p>
                    ) : null}
                  </div>
                  {editTarget.memberships.length > 0 ? (
                    <div className="space-y-1.5">
                      <p className="text-caption font-medium">{t(($) => $.instance_users.workspaces_label)}</p>
                      <p className="text-caption leading-5 text-muted-foreground">
                        {editTarget.memberships.map((membership) =>
                          `${membership.workspace_name} · ${t(($) => $.members.roles[membership.role].label)}`
                        ).join(" / ")}
                      </p>
                    </div>
                  ) : null}
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="instance-user-edit-disabled"
                      checked={editDisabled}
                      disabled={editTarget.is_instance_admin || editTarget.id === currentUserId}
                      onCheckedChange={(checked) => setEditDisabled(checked === true)}
                    />
                    <Label
                      htmlFor="instance-user-edit-disabled"
                      className="cursor-pointer text-caption font-normal"
                    >
                      {t(($) => $.instance_users.disabled_badge)}
                    </Label>
                  </div>
                  <DialogFooter>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setEditTarget(null)}
                      disabled={saving}
                    >
                      {t(($) => $.instance_users.cancel)}
                    </Button>
                    <Button
                      type="submit"
                      disabled={
                        saving ||
                        !editDirty ||
                        !parsedEditLimit.valid ||
                        editQuotaTooLow
                      }
                    >
                      {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                      {saving ? t(($) => $.instance_users.saving) : t(($) => $.instance_users.save)}
                    </Button>
                  </DialogFooter>
                </form>
              ) : editSection === "menus" ? (
                <div className="space-y-4">
                  <div>
                    <p className="text-body font-medium">{t(($) => $.instance_users.menu_section_title)}</p>
                    <p className="mt-1 text-caption leading-5 text-muted-foreground">
                      {t(($) => $.instance_users.menu_section_description)}
                    </p>
                  </div>
                  {accessQuery.isLoading ? (
                    <div className="flex items-center gap-2 py-8 text-caption text-muted-foreground">
                      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                      {t(($) => $.instance_users.loading)}
                    </div>
                  ) : accessQuery.data?.workspaces.length ? (
                    <>
                      <div className="space-y-1.5">
                        <Label htmlFor="instance-user-menu-workspace">{t(($) => $.instance_users.menu_workspace_label)}</Label>
                        <select
                          id="instance-user-menu-workspace"
                          value={menuWorkspaceId}
                          onChange={(event) => setMenuWorkspaceId(event.target.value)}
                          className="h-9 w-full rounded-input border border-input bg-transparent px-2.5 text-body outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          {accessQuery.data.workspaces.map((workspace) => (
                            <option key={workspace.id} value={workspace.id}>{workspace.name}</option>
                          ))}
                        </select>
                      </div>
                      <SettingsCard>
                        {RAIL_SPACES.map((id) => (
                          <div key={id} className="flex items-center justify-between gap-4 border-b border-surface-border px-4 py-3 last:border-b-0">
                            <div>
                              <p className="text-body">{tLayout(($) => $.rail[RAIL_LABEL_KEYS[id]])}</p>
                              <p className="text-caption text-muted-foreground">{t(($) => $.instance_users.menu_available_description)}</p>
                            </div>
                            <Switch
                              checked={menuDraft.rail[id]}
                              onCheckedChange={(checked) => setMenuDraft((current) => ({ ...current, rail: { ...current.rail, [id]: checked === true } }))}
                              aria-label={tLayout(($) => $.rail[RAIL_LABEL_KEYS[id]])}
                            />
                          </div>
                        ))}
                      </SettingsCard>
                      <SettingsCard>
                        {SETTINGS_MENU_GROUPS.map((id) => (
                          <div key={id} className="flex items-center justify-between gap-4 border-b border-surface-border px-4 py-3 last:border-b-0">
                            <div>
                              <p className="text-body">{t(($) => $.page.groups[GROUP_LABEL_KEYS[id]])}</p>
                              <p className="text-caption text-muted-foreground">{t(($) => $.instance_users.menu_available_description)}</p>
                            </div>
                            <Switch
                              checked={id === "account" && (selectedMenuWorkspace?.role === "owner" || selectedMenuWorkspace?.role === "admin") ? true : menuDraft.settingsGroups[id]}
                              onCheckedChange={(checked) => setMenuDraft((current) => ({ ...current, settingsGroups: { ...current.settingsGroups, [id]: checked === true } }))}
                              aria-label={t(($) => $.page.groups[GROUP_LABEL_KEYS[id]])}
                              disabled={id === "account" && (selectedMenuWorkspace?.role === "owner" || selectedMenuWorkspace?.role === "admin")}
                            />
                          </div>
                        ))}
                      </SettingsCard>
                      <DialogFooter>
                        <Button type="button" variant="ghost" onClick={() => setMenuDraft(defaultAccountMenuConfig())} disabled={!menuDirty || menuSaving}>
                          <RotateCcw className="size-4" aria-hidden="true" />
                          {t(($) => $.instance_users.menu_reset)}
                        </Button>
                        <Button type="button" onClick={() => void saveMenu()} disabled={!menuDirty || menuSaving}>
                          {menuSaving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Save className="size-4" aria-hidden="true" />}
                          {menuSaving ? t(($) => $.instance_users.saving) : t(($) => $.instance_users.menu_save)}
                        </Button>
                      </DialogFooter>
                    </>
                  ) : (
                    <p className="py-8 text-caption text-muted-foreground">{t(($) => $.instance_users.menu_no_workspaces)}</p>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <div>
                    <p className="text-body font-medium">{t(($) => $.instance_users.runtime_section_title)}</p>
                    <p className="mt-1 text-caption leading-5 text-muted-foreground">
                      {t(($) => $.instance_users.runtime_section_description)}
                    </p>
                  </div>
                  {accessQuery.isLoading ? (
                    <div className="flex items-center gap-2 py-8 text-caption text-muted-foreground">
                      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                      {t(($) => $.instance_users.runtime_loading)}
                    </div>
                  ) : accessQuery.isError ? (
                    <div className="flex items-center justify-between gap-3 py-8">
                      <p role="alert" className="text-caption text-destructive">
                        {t(($) => $.instance_users.runtime_load_failed)}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void accessQuery.refetch()}
                      >
                        {t(($) => $.instance_users.runtime_retry)}
                      </Button>
                    </div>
                  ) : accessQuery.data?.runtimes.length ? (
                    <div className="space-y-3">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                        <div className="relative min-w-0 flex-1">
                          <Search
                            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <Input
                            value={runtimeSearch}
                            onChange={(event) => setRuntimeSearch(event.target.value)}
                            placeholder={t(($) => $.instance_users.runtime_search_placeholder)}
                            aria-label={t(($) => $.instance_users.runtime_search_placeholder)}
                            className="h-9 pl-9"
                          />
                        </div>
                        <p className="shrink-0 text-caption text-muted-foreground">
                          {t(($) => $.instance_users.runtime_summary, {
                            assigned: runtimeAssignedCount,
                            total: accessQuery.data.runtimes.length,
                          })}
                        </p>
                      </div>
                      <SettingsCard className="max-h-80 overflow-y-auto">
                        {runtimeRows.length ? (
                          runtimeRows.map((runtime) => {
                            const label = runtimeDisplayLabel(runtime);
                            const isOwner = runtime.owner_id === editTarget.id;
                            const isPublic = runtime.visibility === "public";
                            const draft = runtimeDraftFor(runtime);
                            const parsedLimit = parseTokenLimitInput(draft.tokenLimit);
                            const maxLimit = runtimeQuotaLimitFor(runtime);
                            const quotaTooHigh = parsedLimit.valid && parsedLimit.value !== null && maxLimit !== null && parsedLimit.value > maxLimit;
                            const currentLimit = runtime.token_quota?.limit ?? null;
                            const hasChanges = draft.assigned !== runtime.assigned || (
                              draft.assigned && parsedLimit.valid && parsedLimit.value !== currentLimit
                            );
                            const publicForMember = isPublic && runtime.workspace_member;
                            return (
                              <div key={runtime.id} className="flex flex-col gap-3 border-b border-surface-border px-4 py-3 last:border-b-0 sm:flex-row sm:items-start">
                                <div className="flex min-w-0 flex-1 items-start gap-3">
                                  <Switch
                                    checked={draft.assigned}
                                    disabled={isOwner || publicForMember || runtimeBusyId === runtime.id}
                                    onCheckedChange={(checked) => setRuntimeDrafts((current) => ({
                                      ...current,
                                      [runtime.id]: { ...draft, assigned: checked === true },
                                    }))}
                                    aria-label={label}
                                    title={isOwner ? t(($) => $.instance_users.runtime_owner_locked) : undefined}
                                  />
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-body font-medium">{label}</p>
                                    {runtime.workspace_name ? (
                                      <p className="truncate text-caption text-muted-foreground">
                                        {runtime.workspace_name}
                                      </p>
                                    ) : null}
                                    <p className="text-micro text-muted-foreground">
                                      {publicForMember
                                        ? t(($) => $.instance_users.runtime_public)
                                        : draft.assigned
                                          ? t(($) => $.instance_users.runtime_assigned)
                                          : !runtime.workspace_member
                                            ? t(($) => $.instance_users.runtime_workspace_required)
                                            : t(($) => $.instance_users.runtime_unassigned)}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-start gap-2 sm:w-52 sm:shrink-0">
                                  <div className="min-w-0 flex-1">
                                    <Input
                                      inputMode="numeric"
                                      value={draft.tokenLimit}
                                      disabled={isOwner || runtimeBusyId === runtime.id}
                                      onChange={(event) => setRuntimeDrafts((current) => ({
                                        ...current,
                                        [runtime.id]: { ...draft, tokenLimit: event.target.value },
                                      }))}
                                      placeholder={t(($) => $.instance_users.runtime_quota_placeholder)}
                                      aria-label={t(($) => $.instance_users.runtime_quota_input, { name: label })}
                                      aria-invalid={!parsedLimit.valid || quotaTooHigh}
                                      className="h-8"
                                    />
                                    <p className="mt-1 text-micro text-muted-foreground">
                                      {maxLimit === null
                                        ? t(($) => $.instance_users.runtime_quota_unlimited)
                                        : t(($) => $.instance_users.runtime_quota_available, { available: formatTokens(maxLimit) })}
                                    </p>
                                    {!parsedLimit.valid ? (
                                      <p role="alert" className="mt-1 text-micro text-destructive">
                                        {t(($) => $.instance_users.invalid_quota)}
                                      </p>
                                    ) : quotaTooHigh ? (
                                      <p role="alert" className="mt-1 text-micro text-destructive">
                                        {t(($) => $.instance_users.runtime_quota_exceeded, { available: formatTokens(maxLimit) })}
                                      </p>
                                    ) : null}
                                  </div>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={isOwner || runtimeBusyId === runtime.id || !hasChanges || !parsedLimit.valid || quotaTooHigh}
                                    onClick={() => void saveRuntimeAssignment(runtime, draft)}
                                  >
                                    {runtimeBusyId === runtime.id
                                      ? <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                                      : <Save className="size-4" aria-hidden="true" />}
                                    <span className="sr-only">{t(($) => $.instance_users.runtime_save)}</span>
                                  </Button>
                                </div>
                              </div>
                            );
                          })
                        ) : (
                          <p className="px-4 py-8 text-caption text-muted-foreground">
                            {t(($) => $.instance_users.runtime_search_empty)}
                          </p>
                        )}
                      </SettingsCard>
                      <p className="text-caption leading-5 text-muted-foreground">
                        {t(($) => $.instance_users.runtime_save_hint)}
                      </p>
                    </div>
                  ) : (
                    <p className="py-8 text-caption text-muted-foreground">{t(($) => $.instance_users.runtime_empty)}</p>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !busyUserId) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(($) => $.instance_users.delete_title)}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(($) => $.instance_users.delete_description, {
                name: deleteTarget?.name || deleteTarget?.email || "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={Boolean(busyUserId)}>
              {t(($) => $.instance_users.delete_cancel)}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={Boolean(busyUserId)}
              onClick={(event) => {
                event.preventDefault();
                void deleteUser();
              }}
            >
              {busyUserId
                ? t(($) => $.instance_users.deleting)
                : t(($) => $.instance_users.delete_confirm)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsTab>
  );
}
