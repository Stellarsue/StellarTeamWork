import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Plus, Shield, User } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Label } from "@multica/ui/components/ui/label";
import { useCurrentMember } from "@multica/core/permissions";
import { useAuthStore } from "@multica/core/auth";
import { api } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import type { MemberRole, MemberWithUser } from "@multica/core/types";
import { memberListOptions, workspaceKeys } from "@multica/core/workspace/queries";
import { useT } from "../../i18n";
import { resolvePublicFileUrl } from "@multica/core/workspace/avatar-url";
import { ActorAvatar } from "../../common/actor-avatar";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { SettingsCard, SettingsRow, SettingsSection } from "./settings-layout";

const MANAGEABLE_ROLES: MemberRole[] = ["member", "admin"];
type AccountRole = Extract<MemberRole, "member" | "admin">;

function roleIcon(role: MemberRole) {
  return role === "admin" ? Shield : User;
}

/**
 * Workspace account assignment for the host-level account settings page.
 *
 * Administrators create credentials directly for workspace members. Role
 * changes continue to use the member API so the same permission checks apply
 * to both actions.
 */
export function WorkspaceAccountAssignment() {
  const { t } = useT("settings");
  const roleLabels: Record<MemberRole, string> = {
    owner: t(($) => $.members.roles.owner.label),
    admin: t(($) => $.members.roles.admin.label),
    member: t(($) => $.members.roles.member.label),
    guest: t(($) => $.members.roles.guest.label),
  };
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  const { role: currentRole } = useCurrentMember(wsId);
  const currentUserId = useAuthStore((state) => state.user?.id ?? null);
  const membersQuery = useQuery(memberListOptions(wsId));
  const members = membersQuery.data ?? [];
  const canManage = currentRole === "owner" || currentRole === "admin";
  const [accountOpen, setAccountOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [accountRole, setAccountRole] = useState<AccountRole>("member");
  const [saving, setSaving] = useState(false);
  const [busyMember, setBusyMember] = useState<string | null>(null);

  if (!canManage) return null;

  const closeAccountDialog = () => {
    setAccountOpen(false);
    setUsername("");
    setPassword("");
    setDisplayName("");
    setAccountRole("member");
  };

  const invalidate = async () => {
    await qc.invalidateQueries({ queryKey: workspaceKeys.members(wsId) });
  };

  const createAccount = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalizedUsername = username.trim();
    if (!normalizedUsername || !password || saving) return;
    setSaving(true);
    try {
      await api.createWorkspaceAccount(wsId, {
        username: normalizedUsername,
        password,
        display_name: displayName.trim() || undefined,
        role: accountRole,
      });
      await invalidate();
      closeAccountDialog();
      toast.success(t(($) => $.account_management.workspace_accounts.account_created));
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(($) => $.account_management.workspace_accounts.account_create_failed),
      );
    } finally {
      setSaving(false);
    }
  };

  const changeRole = async (member: MemberWithUser, nextRole: MemberRole) => {
    if (member.role === nextRole || busyMember === member.id) return;
    setBusyMember(member.id);
    try {
      await api.updateMember(wsId, member.id, { role: nextRole });
      await invalidate();
      toast.success(t(($) => $.members.toast_role_updated));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t(($) => $.members.toast_role_failed));
    } finally {
      setBusyMember(null);
    }
  };

  return (
    <SettingsSection
      title={t(($) => $.account_management.workspace_accounts.section_title)}
      description={t(($) => $.account_management.workspace_accounts.section_description)}
    >
      <SettingsCard>
        <SettingsRow
          label={t(($) => $.account_management.workspace_accounts.add_account)}
          description={t(($) => $.account_management.workspace_accounts.add_account_description)}
          size="none"
        >
          <Button type="button" variant="outline" onClick={() => setAccountOpen(true)}>
            <Plus className="size-4" aria-hidden="true" />
            {t(($) => $.account_management.workspace_accounts.add_account)}
          </Button>
        </SettingsRow>
        {members.length === 0 && !membersQuery.isLoading ? (
          <div className="px-4 py-6 text-caption text-muted-foreground">
            {t(($) => $.members.no_members)}
          </div>
        ) : (
          members.map((member) => {
            const RoleIcon = roleIcon(member.role);
            const isSelf = member.user_id === currentUserId;
            // Guest assignments require project grants, so keep them read-only
            // here and leave that transition to the full Members page.
            const canEdit =
              !isSelf &&
              member.role !== "guest" &&
              (member.role !== "owner" || currentRole === "owner");
            return (
              <div key={member.id} className="flex items-center gap-3 px-4 py-3">
                <ActorAvatar
                  actorType="member"
                  actorId={member.user_id}
                  name={member.name}
                  avatarUrl={resolvePublicFileUrl(member.avatar_url)}
                  size="md"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body font-medium">
                    {member.name || member.email}
                    {isSelf ? <span className="ml-2 text-caption text-muted-foreground">({t(($) => $.members.you)})</span> : null}
                  </p>
                  <p className="truncate text-caption text-muted-foreground">{member.email}</p>
                </div>
                <RoleIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                {canEdit ? (
                  <select
                    aria-label={t(($) => $.members.change_role)}
                    value={member.role}
                    disabled={busyMember === member.id}
                    onChange={(event) => void changeRole(member, event.target.value as MemberRole)}
                    className="h-8 rounded-input border border-input bg-transparent px-2 text-body outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {(currentRole === "owner"
                      ? (["member", "admin", "owner"] as MemberRole[])
                      : MANAGEABLE_ROLES
                    ).map((option: MemberRole) => (
                      <option key={option} value={option}>
                        {roleLabels[option]}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-body text-muted-foreground">
                    {roleLabels[member.role]}
                  </span>
                )}
                {busyMember === member.id ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
              </div>
            );
          })
        )}
      </SettingsCard>

      <Dialog open={accountOpen} onOpenChange={(open) => !saving && (open ? setAccountOpen(true) : closeAccountDialog())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t(($) => $.account_management.workspace_accounts.add_account)}</DialogTitle>
          </DialogHeader>
          <form className="space-y-4" onSubmit={(event) => void createAccount(event)}>
            <div className="space-y-1.5">
              <Label htmlFor="workspace-account-username">
                {t(($) => $.account_management.workspace_accounts.username_label)}
              </Label>
              <Input
                id="workspace-account-username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="workspace-account-password">
                {t(($) => $.account_management.workspace_accounts.password_label)}
              </Label>
              <Input
                id="workspace-account-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="workspace-account-display-name">
                {t(($) => $.account_management.workspace_accounts.display_name_label)}
              </Label>
              <Input
                id="workspace-account-display-name"
                type="text"
                autoComplete="name"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="workspace-account-role">
                {t(($) => $.members.role_label)}
              </Label>
              <select
                id="workspace-account-role"
                value={accountRole}
                onChange={(event) => setAccountRole(event.target.value as AccountRole)}
                className="h-9 w-full rounded-input border border-input bg-transparent px-2.5 text-body outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {MANAGEABLE_ROLES.map((option: MemberRole) => (
                  <option key={option} value={option}>
                    {roleLabels[option]}
                  </option>
                ))}
              </select>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={closeAccountDialog} disabled={saving}>
                {t(($) => $.members.confirm_cancel)}
              </Button>
              <Button type="submit" disabled={saving || !username.trim() || !password}>
                {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                {saving
                  ? t(($) => $.account_management.workspace_accounts.creating_account)
                  : t(($) => $.account_management.workspace_accounts.create_account)}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}
