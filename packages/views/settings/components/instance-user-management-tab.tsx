"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ban, CheckCircle2, Loader2, Pencil, Plus, Shield, Trash2, UserRound } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Label } from "@multica/ui/components/ui/label";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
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
import { parseTokenLimitInput, remainingAccountTokens } from "@multica/core/workspace";
import { workspaceKeys } from "@multica/core/workspace/queries";
import type { InstanceUser } from "@multica/core/types";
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
  };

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
          if (!open && !saving) setEditTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t(($) => $.instance_users.edit_title)}</DialogTitle>
            <DialogDescription>{t(($) => $.instance_users.edit_description)}</DialogDescription>
          </DialogHeader>
          {editTarget ? (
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
