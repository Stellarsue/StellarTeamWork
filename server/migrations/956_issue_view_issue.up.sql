-- Manual issue-view membership. Views created by the current client use this
-- mode so a new view starts empty and issues can belong to multiple views.
-- Existing filter views keep their historical behaviour.
ALTER TABLE issue_view
    ADD COLUMN assignment_mode TEXT NOT NULL DEFAULT 'filter'
    CHECK (assignment_mode IN ('filter', 'manual'));

CREATE TABLE issue_view_issue (
    workspace_id UUID NOT NULL,
    view_id UUID NOT NULL,
    issue_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (view_id, issue_id)
);
