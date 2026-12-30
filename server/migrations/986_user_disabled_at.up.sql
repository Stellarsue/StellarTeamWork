-- Workspace owners and admins can suspend a local account without removing
-- the account's data. Authentication rejects the account while this value is
-- set, and clearing it restores access.
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ;
