"use client";

import { Search, UserRound } from "@multica/ui/icons";
import { RagDebugTab, SettingsPage } from "@multica/views/settings";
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
          adminOnly: true,
          content: <WebUserManagementSettingsTab />,
        },
      ]}
      extraWorkspaceTabs={[
        {
          value: "rag",
          label: t(($) => $.page.tabs.rag_debug),
          icon: Search,
          adminOnly: true,
          content: <RagDebugTab />,
        },
      ]}
    />
  );
}
