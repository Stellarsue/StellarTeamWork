import type { MemberRole, MemberTokenQuota, UserTokenQuota } from "./workspace";
import type { AgentRuntime } from "./agent";

export interface InstanceUserMembership {
  workspace_id: string;
  workspace_name: string;
  workspace_slug: string;
  role: MemberRole;
}

export interface InstanceUser {
  id: string;
  name: string;
  email: string;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
  disabled: boolean;
  is_instance_admin: boolean;
  has_password: boolean;
  token_quota: UserTokenQuota;
  memberships: InstanceUserMembership[];
}

export interface CreateInstanceUserRequest {
  username: string;
  password: string;
  display_name?: string;
  token_limit?: number | null;
}

export interface UpdateInstanceUserRequest {
  name?: string;
  username?: string;
  password?: string;
  disabled?: boolean;
  token_limit?: number | null;
}

export interface InstanceUserMenuConfig {
  rail: Record<string, boolean>;
  settingsGroups: Record<string, boolean>;
}

export interface InstanceUserWorkspaceAccess {
  id: string;
  name: string;
  slug: string;
  role: MemberRole;
  menu: InstanceUserMenuConfig;
}

export interface InstanceUserRuntimeAccess extends AgentRuntime {
  workspace_name: string;
  assigned: boolean;
  workspace_member: boolean;
  token_quota?: MemberTokenQuota;
}

export interface InstanceUserAccess {
  user_id: string;
  workspaces: InstanceUserWorkspaceAccess[];
  runtimes: InstanceUserRuntimeAccess[];
}

export interface InstanceAdminSettings {
  admin_emails: string[];
  source?: string;
}
