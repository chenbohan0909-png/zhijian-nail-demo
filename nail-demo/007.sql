ALTER TABLE replies ADD COLUMN preference_note text
  CHECK (preference_note IS NULL OR (decision='can_make' AND length(trim(preference_note)) BETWEEN 1 AND 240));
ALTER TABLE inquiries ADD COLUMN preferred_reply_id uuid REFERENCES replies ON DELETE SET NULL;
ALTER TABLE stores ADD COLUMN live_remaining integer NOT NULL DEFAULT 50 CHECK (live_remaining BETWEEN 0 AND 50);
