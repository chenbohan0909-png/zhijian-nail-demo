import { onlineWorker } from "./real/online.js";
import { render } from "./real/render.js";
import { renderFast } from "./real/fast.js";
import { stopStandby } from "./real/locate.js";
import sharp from "sharp";
import { rm } from "node:fs/promises";
import { one, demo } from "./db.js";
import { atomicFiles, storeImage } from "./private-images.js";

// Local integration adapter. Render a colour guide, never a purported model result.
async function samples(t, job) {
  const { rows } =
    await t.sql`SELECT f.finger,f.color_id,d.template_snapshot FROM design_fingers f JOIN design_versions d ON d.id=f.version_id WHERE f.version_id=${job.version_id} AND visible ORDER BY finger`;
  const encode = async (mask) => {
    const patches = rows
      .map((f, i) => {
        const color = f.template_snapshot.colors.find(
          (c) => c.code === f.color_id,
        ).hex;
        if (!/^#[0-9a-f]{6}$/i.test(color)) throw Error("Invalid swatch");
        return `<rect x="${34 + i * 118}" y="${34 + Math.abs(2 - i) * 14}" width="84" height="162" rx="41" fill="${mask ? "white" : color}"/>`;
      })
      .join("");
    return sharp(
      Buffer.from(
        `<svg width="624" height="256" xmlns="http://www.w3.org/2000/svg"><rect width="624" height="256" fill="${mask ? "black" : "#faf1ed"}"/>${patches}</svg>`,
      ),
    )
      .png()
      .toBuffer();
  };
  return Promise.all([encode(true), encode(false)]);
}
const errors = {
  permission: "PROVIDER_DISABLED",
  quota: "QUOTA_EXCEEDED",
  failed: "SAMPLE_ERROR",
  uncertain: "DELIVERY_UNKNOWN",
  retake: "HAND_UNCLEAR",
};
export function createRunner(db, folder, options = {}) {
  const { manual = false, delay = 1100 } = options;
  const online = onlineWorker(db, folder, options);
  async function tick() {
    const { rows } =
      await db.sql`UPDATE assets SET deleted_at=coalesce(deleted_at,now()) WHERE cleaned_at IS NULL AND (deleted_at IS NOT NULL OR expires_at<=now()) AND session_id IN (SELECT id FROM sessions WHERE store_id=${demo}) RETURNING object_key,id`;
    for (const file of rows) {
      await rm(folder + "/" + file.object_key, { force: true });
      await db.sql`UPDATE assets SET cleaned_at=now() WHERE id=${file.id}`;
    }
    await db.sql`UPDATE jobs SET status=CASE WHEN config LIKE 'image-live-v1/%' THEN 'queued' ELSE 'uncertain' END,reason=CASE WHEN config NOT LIKE 'image-live-v1/%' THEN 'DELIVERY_UNKNOWN' END,lease_until=null WHERE store_id=${demo} AND scenario='live' AND status='running' AND lease_until<=now()`;
    // A crashed worker may only requeue a job with no recorded dispatch.
    await db.sql`UPDATE jobs SET status=CASE WHEN submitted_at IS NULL THEN 'queued' ELSE 'uncertain' END,reason=CASE WHEN submitted_at IS NOT NULL THEN 'DELIVERY_UNKNOWN' END,lease_until=null
   WHERE kind='tryon' AND scenario IS DISTINCT FROM 'live' AND store_id=${demo} AND status='running' AND lease_until<=now()`;
    await db.sql`UPDATE jobs SET status='failed',reason='ASSET_DELETED',finished_at=now(),lease_until=null WHERE store_id=${demo} AND status IN ('queued','running','uncertain') AND hand_id IN (SELECT id FROM assets WHERE deleted_at IS NOT NULL OR expires_at<=now())`;
    await online.dispatch();
    const claim =
      await one(db.sql`UPDATE jobs SET status='running',lease_until=now()+interval '30 seconds',submitted_at=now(),provider_ref=gen_random_uuid()
    WHERE id=(SELECT id FROM jobs WHERE store_id=${demo} AND kind='tryon' AND scenario IS DISTINCT FROM 'live' AND status='queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id`);
    const pending =
      await db.sql`SELECT j.id,j.provider_ref,j.scenario,j.version_id,a.object_key FROM jobs j JOIN assets a ON a.id=j.hand_id
    WHERE j.kind='tryon' AND j.scenario IS DISTINCT FROM 'live' AND j.store_id=${demo} AND j.status='running'
    AND a.deleted_at IS NULL AND a.expires_at>now()
    AND (j.scenario IN ('fast','permission','quota') OR extract(epoch from (now()-j.submitted_at))*1000>=CASE WHEN j.scenario='slow' THEN ${delay * 5}::int ELSE ${delay}::int END)`;
    for (const item of pending.rows) {
      try {
        // Let deletion and status reads proceed during local detection. The
        // asset and lease are checked again in the transaction before saving.
        const local = item.scenario === "fast" ? await renderFast(db, folder, item) : null;
        await atomicFiles(db, async (t, files) => {
          const job = await one(
            t.sql`SELECT j.*,a.object_key,a.session_id FROM jobs j JOIN assets a ON a.id=j.hand_id WHERE j.id=${item.id} AND j.provider_ref=${item.provider_ref} AND j.status='running' AND j.lease_until>now() AND a.deleted_at IS NULL AND a.expires_at>now() FOR UPDATE`,
          );
          if (!job) return;
          const reason = errors[job.scenario];
          if (reason) {
            await t.sql`UPDATE jobs SET status=${job.scenario === "uncertain" ? "uncertain" : "failed"},reason=${reason},lease_until=null,finished_at=now() WHERE id=${job.id}`;
            return;
          }
          const [mask, result, config = job.config] =
            local ?? (job.scenario === "verified"
              ? await render(t, folder, job)
              : await samples(t, job));
          const save = (bytes, kind) =>
            storeImage(
              t,
              folder,
              job.session_id,
              bytes,
              kind,
              files,
              job.hand_id,
            );
          const m = await save(mask, "mask"),
            r = await save(result, "result");
          await t.sql`UPDATE jobs SET config=${config},mask_id=${m.id},result_id=${r.id},status='succeeded',finished_at=now(),lease_until=null WHERE id=${job.id}`;
        });
      } catch (err) {
        const failure = ["HAND_UNCLEAR", "DESIGN_UNSUPPORTED"].includes(
          err.message,
        )
          ? err.message
          : "OUTPUT_INVALID";
        await db.sql`UPDATE jobs SET status='failed',reason=${failure},lease_until=null,finished_at=now() WHERE id=${item.id} AND provider_ref=${item.provider_ref} AND status='running'`;
      }
    }
    return claim;
  }
  let active;
  // Keep the periodic sweep for recovery. Fresh jobs needn't wait for it.
  let stopped = false;
  function wake() {
    if (!manual && !active && !stopped)
      active = tick()
        .catch(() => console.error("Try-on queue unavailable"))
        .finally(() => { active = null; });
  }
  const timer = manual ? null : setInterval(wake, 350);
  return {
    tick,
    wake,
    liveStage: online.stage,
    waitOnline: online.wait,
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      stopStandby();
      await active;
      await online.wait();
    },
  };
}
