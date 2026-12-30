-- name: GetInstanceAdminSettings :one
SELECT singleton, configured, admin_emails, updated_at
FROM instance_admin_settings
WHERE singleton = true;

-- name: UpsertInstanceAdminSettings :one
INSERT INTO instance_admin_settings (singleton, configured, admin_emails)
VALUES (true, true, sqlc.arg(admin_emails)::text[])
ON CONFLICT (singleton) DO UPDATE SET
    configured = true,
    admin_emails = EXCLUDED.admin_emails,
    updated_at = now()
RETURNING singleton, configured, admin_emails, updated_at;
