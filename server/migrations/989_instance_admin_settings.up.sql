-- Persist the instance administrator allowlist so operators can manage it
-- without editing the deployment environment or restarting the API.
CREATE TABLE instance_admin_settings (
    singleton     BOOLEAN NOT NULL DEFAULT true PRIMARY KEY CHECK (singleton),
    configured    BOOLEAN NOT NULL DEFAULT false,
    admin_emails  TEXT[] NOT NULL DEFAULT '{}',
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO instance_admin_settings (singleton) VALUES (true);
