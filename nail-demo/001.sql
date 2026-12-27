CREATE TABLE stores(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, demo boolean DEFAULT false);
CREATE UNIQUE INDEX single_demo ON stores(demo) WHERE demo;
CREATE TABLE works(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid REFERENCES stores ON DELETE CASCADE, name text, position int, active boolean DEFAULT true, template_json jsonb, UNIQUE(store_id,position));
CREATE TABLE colors(store_id uuid REFERENCES stores ON DELETE CASCADE, code text, material text, hex text, PRIMARY KEY(store_id,code));
CREATE TABLE price_rules(work_id uuid REFERENCES works ON DELETE CASCADE, revision int, base_cents int CHECK(base_cents>=0), duration_min int, delta_json jsonb, PRIMARY KEY(work_id,revision));
CREATE TABLE sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid REFERENCES stores ON DELETE CASCADE, token_hash text UNIQUE, role text CHECK(role IN ('customer','merchant')), expires_at timestamptz DEFAULT now()+interval '8 hours');
CREATE TABLE requests(session_id uuid REFERENCES sessions ON DELETE CASCADE, key_hash text, payload jsonb, result jsonb, PRIMARY KEY(session_id,key_hash));
CREATE TABLE assets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid REFERENCES sessions ON DELETE CASCADE, object_key uuid UNIQUE NOT NULL, kind text DEFAULT 'hand', expires_at timestamptz DEFAULT now()+interval '1 hour');
CREATE TABLE jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid REFERENCES stores ON DELETE CASCADE, kind text, status text DEFAULT 'queued', trace_id uuid DEFAULT gen_random_uuid(), created_at timestamptz DEFAULT now());
