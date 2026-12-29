import { useState } from "react";
import { toast } from "sonner";
import { Loader2, ShieldCheck, UserPlus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { useAuthStore } from "@multica/core/auth";
import { resolvePublicFileUrl } from "@multica/core/workspace/avatar-url";
import { ActorAvatar } from "@multica/ui/components/common/actor-avatar";
import { useT } from "../../i18n";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsTab,
} from "./settings-layout";
import { WorkspaceAccountAssignment } from "./workspace-account-assignment";

export type AccountManagementVariant = "desktop" | "web";

export function AccountManagementSettingsTab({
  onAddAccount,
  variant = "desktop",
}: {
  onAddAccount: () => void | Promise<void>;
  variant?: AccountManagementVariant;
}) {
  const { t } = useT("settings");
  const user = useAuthStore((state) => state.user);
  const [openingLogin, setOpeningLogin] = useState(false);
  const copy =
    variant === "web"
      ? {
          description: t(($) => $.account_management.web.description),
          currentAccountDescription: t(($) => $.account_management.web.current_account_description),
          addSection: t(($) => $.account_management.web.add_section),
          addAccount: t(($) => $.account_management.web.add_account),
          addAccountDescription: t(($) => $.account_management.web.add_account_description),
          loginOtherAccount: t(($) => $.account_management.web.login_other_account),
          loginOpening: t(($) => $.account_management.web.login_opening),
          securityNote: t(($) => $.account_management.web.security_note),
        }
      : {
          description: t(($) => $.account_management.description),
          currentAccountDescription: t(($) => $.account_management.current_account_description),
          addSection: t(($) => $.account_management.add_section),
          addAccount: t(($) => $.account_management.add_account),
          addAccountDescription: t(($) => $.account_management.add_account_description),
          loginOtherAccount: t(($) => $.account_management.login_other_account),
          loginOpening: t(($) => $.account_management.login_opening),
          securityNote: t(($) => $.account_management.security_note),
        };

  const openLogin = async () => {
    if (openingLogin) return;
    setOpeningLogin(true);
    try {
      await onAddAccount();
      toast.success(t(($) => $.account_management.login_started));
    } catch {
      toast.error(t(($) => $.account_management.login_open_failed));
    } finally {
      setOpeningLogin(false);
    }
  };

  return (
    <SettingsTab title={t(($) => $.page.tabs.accounts)} description={copy.description} scope="account">
      <SettingsSection title={t(($) => $.account_management.current_section)}>
        <SettingsCard>
          <SettingsRow
            label={t(($) => $.account_management.current_account)}
            description={copy.currentAccountDescription}
            size="none"
          >
            <div className="flex min-w-0 items-center gap-2.5 sm:min-w-56 sm:justify-end">
              <ActorAvatar
                name={user?.name ?? ""}
                initials={(user?.name || "U").charAt(0).toUpperCase()}
                avatarUrl={resolvePublicFileUrl(user?.avatar_url)}
                size="md"
              />
              <div className="min-w-0 text-left sm:max-w-56">
                <p className="truncate text-body font-medium">{user?.name}</p>
                <p className="truncate text-caption text-muted-foreground">{user?.email}</p>
              </div>
            </div>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <WorkspaceAccountAssignment />

      <SettingsSection title={copy.addSection}>
        <SettingsCard>
          <SettingsRow label={copy.addAccount} description={copy.addAccountDescription} size="none">
            <Button type="button" variant="outline" onClick={() => void openLogin()} disabled={openingLogin}>
              {openingLogin ? (
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <UserPlus className="size-4" aria-hidden="true" />
              )}
              {openingLogin ? copy.loginOpening : copy.loginOtherAccount}
            </Button>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <div className="flex items-start gap-3 rounded-xl border border-surface-border bg-muted/40 px-4 py-3 text-body">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <p className="text-caption leading-5 text-muted-foreground">{copy.securityNote}</p>
      </div>
    </SettingsTab>
  );
}
