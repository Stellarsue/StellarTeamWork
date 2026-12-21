export { CoreProvider } from "./core-provider";
export type { CoreProviderProps, ClientIdentity } from "./types";
export { AuthInitializer } from "./auth-initializer";
export { defaultStorage } from "./storage";
export { createPersistStorage } from "./persist-storage";
export { createWorkspaceAwareStorage, setCurrentWorkspace, getCurrentSlug, getCurrentWsId, subscribeToCurrentSlug, registerForWorkspaceRehydration } from "./workspace-storage";
export { clearWorkspaceStorage } from "./storage-cleanup";
export { clearClientSessionData } from "./session-cleanup";
export {
  CONNECTION_SETTINGS_KEY,
  DEFAULT_CONNECTION_SETTINGS,
  DEFAULT_LOCAL_API_URL,
  readConnectionSettings,
  resolveConnectionApiBaseUrl,
  sanitizeConnectionSettings,
  saveConnectionSettings,
} from "./connection-settings";
export type { ConnectionMode, ConnectionSettings } from "./connection-settings";
export {
  registerSystemNotificationClickHandler,
  isWebNotificationSupported,
  getWebNotificationPermission,
  requestWebNotificationPermission,
  showWebNotification,
  showSystemNotification,
  systemNotificationSuppressedByFocus,
  systemNotificationPath,
  type SystemNotificationPayload,
  type WebNotificationPermission,
} from "./system-notification";
