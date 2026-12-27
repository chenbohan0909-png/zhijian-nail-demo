ALTER TABLE demo_hands DROP CONSTRAINT demo_hands_pkey;
ALTER TABLE demo_hands ADD COLUMN fixture boolean NOT NULL DEFAULT true;
CREATE UNIQUE INDEX one_fixture ON demo_hands(session_id) WHERE fixture;
ALTER TABLE assets ADD COLUMN source_id uuid REFERENCES assets ON DELETE CASCADE,
 ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN deleted_at timestamptz, ADD COLUMN cleaned_at timestamptz;
CREATE INDEX asset_parent ON assets(source_id);
ALTER TABLE jobs ADD COLUMN version_id uuid REFERENCES design_versions ON DELETE CASCADE,
 ADD COLUMN hand_id uuid REFERENCES assets ON DELETE CASCADE,
 ADD COLUMN config text, ADD COLUMN scenario text,
 ADD COLUMN lease_until timestamptz, ADD COLUMN submitted_at timestamptz,
 ADD COLUMN provider_ref uuid, ADD COLUMN finished_at timestamptz,
 ADD COLUMN reason text, ADD COLUMN result_id uuid REFERENCES assets ON DELETE CASCADE,
 ADD COLUMN mask_id uuid REFERENCES assets ON DELETE CASCADE;
CREATE UNIQUE INDEX active_render ON jobs(version_id) WHERE status IN ('queued','running','uncertain');
CREATE INDEX render_history ON jobs(version_id,created_at DESC);
