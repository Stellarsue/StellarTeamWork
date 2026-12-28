import { AccountManagementSettingsTab } from "@multica/views/settings";

export function UserManagementSettingsTab() {
  const openLogin = async () => {
    const result = await window.desktopAPI.startBrowserLogin();
    if (!result.ok) throw new Error("Unable to open the sign-in page");
  };

  return <AccountManagementSettingsTab onAddAccount={openLogin} />;
}
