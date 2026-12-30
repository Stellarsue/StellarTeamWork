"use client";

import { ListTree, Search, UserRound, Users } from "@multica/ui/icons";
import {
  InstanceUserManagementTab,
  MenuManagementTab,
  RagDebugTab,
  SettingsPage,
} from "@multica/views/settings";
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
        {
          value: "instance-users",
          label: t(($) => $.page.tabs.instance_users),
          icon: Users,
          instanceAdminOnly: true,
          content: <InstanceUserManagementTab />,
        },
        {
          value: "menu-management",
          label: t(($) => $.page.tabs.menu_management),
          icon: ListTree,
          adminOnly: true,
          content: <MenuManagementTab />,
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
