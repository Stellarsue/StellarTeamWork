ALTER TABLE autopilot_trigger
    ADD COLUMN schedule_type TEXT NOT NULL DEFAULT 'recurring';

ALTER TABLE autopilot_trigger
    ADD CONSTRAINT autopilot_trigger_schedule_type_check
    CHECK (schedule_type IN ('recurring', 'once'));
