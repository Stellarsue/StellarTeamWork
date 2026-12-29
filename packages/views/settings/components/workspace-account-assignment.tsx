import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Plus, Shield, User, Users } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Label } from "@multica/ui/components/ui/label";
import { useCurrentMember } from "@multica/core/permissions";
import { useAuthStore } from "@multica/core/auth";
import { api } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import type { MemberRole, MemberWithUser } from "@multica/core/types";
import {
  invitationListOptions,
  memberListOptions,
  workspaceKeys,
} from "@multica/core/workspace/queries";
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

function roleIcon(role: MemberRole) {
  return role === "admin" ? Shield : User;
}

/**
 * Workspace account assignment for the host-level account settings page.
 *
 * The server already treats workspace membership as the account assignment
 * boundary. This section deliberately uses those APIs instead of creating a
 * second account table, so invitations and role changes stay subject to the
 * same owner/admin checks and seat limits as the Members page.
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
  const invitationsQuery = useQuery(invitationListOptions(wsId));
  const members = membersQuery.data ?? [];
  const invitations = invitationsQuery.data ?? [];
  const canManage = currentRole === "owner" || currentRole === "admin";
  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<MemberRole>("member");
  const [saving, setSaving] = useState(false);
  const [busyMember, setBusyMember] = useState<string | null>(null);

  if (!canManage) return null;

  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: workspaceKeys.members(wsId) }),
      qc.invalidateQueries({ queryKey: workspaceKeys.invitations(wsId) }),
    ]);
  };

  const invite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || saving) return;
    setSaving(true);
    try {
      await api.createMember(wsId, { email: normalizedEmail, role: inviteRole });
      await invalidate();
      setInviteOpen(false);
      setEmail("");
      setInviteRole("member");
      toast.success(t(($) => $.members.toast_invitation_sent));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t(($) => $.members.toast_invitation_failed));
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
      title={t(($) => $.members.members_label)}
    >
      <SettingsCard>
        <SettingsRow
          label={t(($) => $.members.invite_title)}
          size="none"
        >
          <Button type="button" variant="outline" onClick={() => setInviteOpen(true)}>
            <Plus className="size-4" aria-hidden="true" />
            {t(($) => $.members.invite_title)}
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
        {invitations.map((invitation) => (
          <div key={invitation.id} className="flex items-center gap-3 px-4 py-3 text-muted-foreground">
            <Users className="size-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-body">{invitation.invitee_email}</p>
              <p className="text-caption">{t(($) => $.members.pending_label)}</p>
            </div>
            <span className="text-body">{roleLabels[invitation.role]}</span>
          </div>
        ))}
      </SettingsCard>

      <Dialog open={inviteOpen} onOpenChange={(open) => !saving && setInviteOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t(($) => $.members.invite_title)}</DialogTitle>
          </DialogHeader>
          <form className="space-y-4" onSubmit={(event) => void invite(event)}>
            <div className="space-y-1.5">
              <Label htmlFor="account-invite-email">{t(($) => $.members.email_label)}</Label>
              <Input
                id="account-invite-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder={t(($) => $.members.invite_email_placeholder)}
                required
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="account-invite-role">{t(($) => $.members.role_label)}</Label>
              <select
                id="account-invite-role"
                value={inviteRole}
                onChange={(event) => setInviteRole(event.target.value as MemberRole)}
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
              <Button type="button" variant="ghost" onClick={() => setInviteOpen(false)} disabled={saving}>
                {t(($) => $.members.confirm_cancel)}
              </Button>
              <Button type="submit" disabled={saving || !email.trim()}>
                {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                {saving ? t(($) => $.members.inviting) : t(($) => $.members.invite_button)}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}
