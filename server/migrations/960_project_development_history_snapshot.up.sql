CREATE TABLE project_development_history_snapshot (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    history_id         UUID NOT NULL,
    week_start         DATE NOT NULL,
    week_end           DATE NOT NULL,
    summary_markdown   TEXT NOT NULL DEFAULT '',
    conversation_count INTEGER NOT NULL DEFAULT 0,
    message_count      INTEGER NOT NULL DEFAULT 0,
    conversations      JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (history_id, week_start)
);
