"use client";

import { UserRound } from "@multica/ui/icons";
import { SettingsPage } from "@multica/views/settings";
import { useT } from "@multica/views/i18n";
import { WebUserManagementSettingsTab } from "./web-user-management-settings-tab";

export function WebSettingsPage() {
  const { t } = useT("settings");

  return (
    <SettingsPage
      extraAccountTabs={[
        {
          value: "accounts",
          label: t(($) => $.page.tabs.accounts),
          icon: UserRound,
          content: <WebUserManagementSettingsTab />,
        },
      ]}
    />
  );
}
