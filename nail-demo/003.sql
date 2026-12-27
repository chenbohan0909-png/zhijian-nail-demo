ALTER TABLE price_rules ADD COLUMN removal_json jsonb NOT NULL DEFAULT '{"cents":2000,"included":false,"colors_included":false}';
UPDATE price_rules p SET removal_json='{"cents":2000,"included":true,"colors_included":true}'
FROM works w JOIN stores s ON s.id=w.store_id
WHERE s.demo AND w.position=2 AND p.work_id=w.id AND p.revision=1;
CREATE TABLE estimates(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 version_id uuid NOT NULL REFERENCES design_versions ON DELETE CASCADE,
 rule_revision int NOT NULL,
 rule_snapshot jsonb NOT NULL,
 removal_state text NOT NULL CHECK(removal_state IN ('unknown','none','required')),
 lines jsonb NOT NULL,
 pending jsonb NOT NULL,
 known_cents int NOT NULL CHECK(known_cents>=0),
 total_cents int CHECK(total_cents>=0),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((total_cents IS NULL)=(removal_state='unknown'))
);
CREATE INDEX estimate_history ON estimates(version_id,created_at DESC);
