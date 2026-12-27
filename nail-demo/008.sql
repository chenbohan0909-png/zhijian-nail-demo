-- An estimate is provisional until every unknown charge has been resolved.
-- Preserve the amounts and pending lists on prior snapshots.
ALTER TABLE estimates DROP CONSTRAINT estimates_check;
ALTER TABLE estimates ADD CONSTRAINT estimate_pending_total CHECK (
  jsonb_typeof(pending) = 'array'
  AND (total_cents IS NULL) = (jsonb_array_length(pending) > 0)
  AND (removal_state = 'unknown') = (pending ? 'removal')
);
-- Restore the presentation mode in independent tabs of the same session.
-- This is a display hint, never consent to send a photograph.
ALTER TABLE demo_hands ADD COLUMN photo_mode text
  CHECK (photo_mode IN ('demo','verified','live','manual'));
