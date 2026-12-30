import type { MemberRole } from "./workspace";
import type { UserTokenQuota } from "./workspace";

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

export interface InstanceAdminSettings {
  admin_emails: string[];
  source?: string;
}
