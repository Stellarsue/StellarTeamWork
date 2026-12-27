ALTER TABLE autopilot_trigger
    DROP CONSTRAINT autopilot_trigger_schedule_type_check;

ALTER TABLE autopilot_trigger
    DROP COLUMN schedule_type;
