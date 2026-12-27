CREATE TABLE saved_slots(
 session_id uuid REFERENCES sessions ON DELETE CASCADE,
 slot text CHECK(slot IN ('A','B')),
 revision integer NOT NULL CHECK(revision>0),
 version_id uuid NOT NULL REFERENCES design_versions ON DELETE CASCADE,
 job_id uuid NOT NULL REFERENCES jobs ON DELETE CASCADE,
 estimate_id uuid NOT NULL REFERENCES estimates ON DELETE CASCADE,
 PRIMARY KEY(session_id,slot), UNIQUE(session_id,version_id)
);
CREATE TABLE inquiry_previews(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 session_id uuid NOT NULL REFERENCES sessions ON DELETE CASCADE,
 snapshot jsonb NOT NULL,
 expires_at timestamptz DEFAULT now()+interval '10 minutes',
 invalidated boolean NOT NULL DEFAULT false,
 used_at timestamptz
);
CREATE INDEX preview_owner ON inquiry_previews(session_id);
CREATE TABLE inquiries(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 store_id uuid NOT NULL,
 session_id uuid NOT NULL,
 public_no uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 preview_id uuid UNIQUE NOT NULL REFERENCES inquiry_previews ON DELETE CASCADE,
 selected_reply_id uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(store_id,session_id) REFERENCES sessions(store_id,id) ON DELETE CASCADE
);
CREATE TABLE inquiry_items(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 inquiry_id uuid NOT NULL REFERENCES inquiries ON DELETE CASCADE,
 position int NOT NULL CHECK(position IN (1,2)),
 version_id uuid NOT NULL REFERENCES design_versions ON DELETE CASCADE,
 estimate_id uuid NOT NULL REFERENCES estimates ON DELETE CASCADE,
 merchant_snapshot jsonb NOT NULL,
 UNIQUE(inquiry_id,position), UNIQUE(inquiry_id,version_id)
);
CREATE TABLE replies(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 item_id uuid NOT NULL REFERENCES inquiry_items ON DELETE CASCADE,
 revision int NOT NULL CHECK(revision>0),
 decision text NOT NULL CHECK(decision IN ('can_make','adjust','cannot_make')),
 price_cents integer, duration_min integer,
 reason text, suggestion text, fee_note text, recommended_work_id uuid,
 created_at timestamptz DEFAULT now(),
 UNIQUE(item_id,revision),
 CHECK(CASE decision WHEN 'can_make' THEN price_cents IS NOT NULL AND price_cents>=0 AND duration_min IS NOT NULL AND duration_min>0
 WHEN 'adjust' THEN suggestion IS NOT NULL AND fee_note IS NOT NULL AND price_cents IS NULL
 ELSE reason IS NOT NULL AND price_cents IS NULL END)
);
ALTER TABLE inquiries ADD FOREIGN KEY(selected_reply_id) REFERENCES replies ON DELETE SET NULL;
CREATE FUNCTION expire_previews() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE inquiry_previews SET invalidated=true WHERE session_id=NEW.session_id AND used_at IS NULL AND NOT invalidated;
 RETURN NEW;
END $$;
CREATE TRIGGER edited AFTER INSERT ON design_versions FOR EACH ROW EXECUTE FUNCTION expire_previews();
CREATE TRIGGER replaced AFTER INSERT OR UPDATE ON saved_slots FOR EACH ROW EXECUTE FUNCTION expire_previews();
