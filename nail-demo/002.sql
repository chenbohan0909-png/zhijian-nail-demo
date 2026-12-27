ALTER TABLE sessions ADD UNIQUE(store_id,id);
ALTER TABLE works ADD UNIQUE(store_id,id);

-- H1 is a session-local visibility fixture, without a file or download URL.
CREATE TABLE demo_hands(
  session_id uuid PRIMARY KEY REFERENCES sessions ON DELETE CASCADE,
  id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
  UNIQUE(session_id,id)
);
CREATE TABLE design_versions(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL,
  session_id uuid NOT NULL,
  work_id uuid NOT NULL,
  hand_asset_id uuid NOT NULL,
  series_id uuid NOT NULL,
  parent_id uuid,
  revision integer NOT NULL CHECK(revision>0),
  template_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((revision=1)=(parent_id IS NULL)),
  UNIQUE(series_id,revision),
  UNIQUE(store_id,session_id,work_id,hand_asset_id,series_id,id),
  FOREIGN KEY(store_id,session_id) REFERENCES sessions(store_id,id) ON DELETE CASCADE,
  FOREIGN KEY(store_id,work_id) REFERENCES works(store_id,id) ON DELETE CASCADE,
  FOREIGN KEY(session_id,hand_asset_id) REFERENCES demo_hands(session_id,id) ON DELETE CASCADE,
  FOREIGN KEY(store_id,session_id,work_id,hand_asset_id,series_id,parent_id)
    REFERENCES design_versions(store_id,session_id,work_id,hand_asset_id,series_id,id)
);
CREATE INDEX design_history ON design_versions(session_id,created_at DESC);
CREATE TABLE design_fingers(
  version_id uuid REFERENCES design_versions ON DELETE CASCADE,
  finger text CHECK(finger ~ '^[LR][1-5]$'),
  color_id text NOT NULL,
  craft_json jsonb NOT NULL,
  source text NOT NULL CHECK(source IN ('template','custom')),
  visible boolean NOT NULL,
  CHECK(visible OR source='template'),
  PRIMARY KEY(version_id,finger)
);
