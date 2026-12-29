-- Password credentials for administrator-provisioned accounts.  Passwords are
-- stored as bcrypt hashes (via pgcrypto) and are never persisted in plaintext.
ALTER TABLE "user"
    ADD COLUMN IF NOT EXISTS password_hash TEXT;
