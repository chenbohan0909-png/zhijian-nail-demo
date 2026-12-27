CREATE TABLE agent_tasks(
 id uuid PRIMARY KEY,
 store_id uuid NOT NULL,
 session_id uuid NOT NULL,
 parent_task_id uuid REFERENCES agent_tasks ON DELETE CASCADE,
 trace_id uuid NOT NULL,
 intent text NOT NULL,
 attempts int NOT NULL CHECK(attempts BETWEEN 1 AND 2),
 status text NOT NULL CHECK(status IN ('queued','running','needs_input','succeeded','failed','uncertain')),
 version_id uuid REFERENCES design_versions ON DELETE CASCADE,
 job_id uuid REFERENCES jobs ON DELETE CASCADE,
 result jsonb NOT NULL,
 created_at timestamptz DEFAULT now(),
 FOREIGN KEY(store_id,session_id) REFERENCES sessions(store_id,id) ON DELETE CASCADE
);
CREATE INDEX agent_job ON agent_tasks(job_id);
CREATE TABLE agent_events(
 task_id uuid NOT NULL REFERENCES agent_tasks ON DELETE CASCADE,
 tool text NOT NULL, summary jsonb NOT NULL,
 elapsed_ms int NOT NULL, code text NOT NULL,
 created_at timestamptz DEFAULT now()
);
CREATE FUNCTION agent_job_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE agent_tasks SET status=CASE WHEN NEW.version_id<>version_id
   OR (NEW.status='succeeded' AND (NEW.result_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM assets a JOIN design_versions d ON d.id=NEW.version_id
    WHERE a.id=NEW.result_id AND a.kind='result' AND a.source_id=NEW.hand_id
      AND d.hand_asset_id=NEW.hand_id AND a.session_id=d.session_id AND a.deleted_at IS NULL)))
   THEN 'failed' ELSE NEW.status END
 WHERE job_id=NEW.id;
 INSERT INTO agent_events(task_id,tool,summary,elapsed_ms,code)
 SELECT id,'validate_result','{}',greatest(0,extract(epoch from (now()-NEW.created_at))*1000)::int,status
 FROM agent_tasks WHERE job_id=NEW.id AND NEW.status IN ('failed','uncertain','succeeded');
 RETURN NEW;
END $$;
CREATE TRIGGER agent_job_update AFTER UPDATE OF status ON jobs FOR EACH ROW
WHEN (NEW.kind='tryon') EXECUTE FUNCTION agent_job_status();
