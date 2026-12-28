"use client";

import { useLogout } from "@multica/views/auth";
import { AccountManagementSettingsTab } from "@multica/views/settings";

export function WebUserManagementSettingsTab() {
  const logout = useLogout();

  return <AccountManagementSettingsTab variant="web" onAddAccount={logout} />;
}
