import { sceneOf } from "../nail-ui/public/charms.js";
import { skillVersion } from "./real/style-guide.js";
import { detectHand, forgetHand, warmHand } from "./real/locate.js";
import { onlineProvider, onlinePrefix, compositor } from "./real/online.js";
import multer from "multer";
import sharp from "sharp";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { storeImage, atomicFiles } from "./private-images.js";

import { isDeepStrictEqual } from "node:util";
import { demo, one } from "./db.js";
import { createRunner } from "./runner.js";

const upload = multer({
  limits: { fileSize: 24 * 1024 * 1024 + 1, files: 1, fields: 2, fieldSize: 32 },
}).single("file");
const check = (ok, status = 422, code = "INVALID_INPUT") => {
  if (!ok) throw Object.assign(new Error(code), { status, problem: code });
};
const found = (value) => {
  check(value, 404, "NOT_FOUND");
  return value;
};

const run = promisify(execFile);
async function decodeHeic(bytes) {
  check(process.platform === "darwin", 422, "HEIC_UNAVAILABLE");
  check(bytes.toString("ascii", 4, 8) === "ftyp" &&
    ["heic", "heix", "mif1"].includes(bytes.toString("ascii", 8, 12)), 422, "INVALID_UPLOAD");
  const folder = await mkdtemp(join(tmpdir(), "nail-convert-"));
  try {
    const source = join(folder, "photo.heic"), dest = join(folder, "photo.png");
    await writeFile(source, bytes, { mode: 0o600 });
    const sips = (...args) => run("/usr/bin/sips", args, { timeout: 12000, maxBuffer: 4096 });
    const { stdout } = await sips("-g", "pixelWidth", "-g", "pixelHeight", source);
    const w = Number(stdout.match(/pixelWidth: (\d+)/)?.[1]);
    const h = Number(stdout.match(/pixelHeight: (\d+)/)?.[1]);
    check(w * h <= 64000000, 422, "INVALID_UPLOAD");
    check(Math.min(w, h) >= 256, 422, "HAND_UNCLEAR");
    const resize = Math.max(w, h) > 1920 ? ["-Z", "1920"] : [];
    await sips(...resize, "-s", "format", "png", source, "--out", dest);
    return await readFile(dest);
  } catch (e) {
    if (e.problem) throw e;
    check(false, 422, "HEIC_UNAVAILABLE");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function normalize(file) {
  check(
    file && ["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"].includes(file.mimetype),
  );
  const heic = ["image/heic", "image/heif"].includes(file.mimetype);
  check(file.size <= (heic ? 24 : 8) * 1024 * 1024, 422, "INVALID_UPLOAD");
  try {
    const image = sharp(heic ? await decodeHeic(file.buffer) : file.buffer, {
      limitInputPixels: 24000000,
      failOn: "warning",
    });
    const m = await image.metadata();
    check("image/" + m.format === (heic ? "image/png" : file.mimetype) && (!m.pages || m.pages === 1));
    check(!m.orientation || (m.orientation >= 1 && m.orientation <= 8));
    check(Math.min(m.width, m.height) >= 256, 422, "HAND_UNCLEAR");
    return await image
      .autoOrient()
      .resize(1920, 1920, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#fff" })
      .png()
      .toBuffer();
  } catch (e) {
    if (e.problem) throw e;
    check(false);
  }
}

export function installTryons(api, { db, folder }, options) {
  const { hash, uuid } = options;
  const runner = createRunner(db, folder, options);
  const guard = (fn) => async (q, r) => {
    if (q.session.role !== "customer") return r.fail(403, "FORBIDDEN");
    try {
      await fn(q, r, q.session.id);
    } catch (e) {
      if (e.problem) return r.fail(e.status, e.problem);
      throw e;
    }
  };
  const write = (status, prepare, execute) =>
    guard(async (q, r, session) => {
      const key = q.get("idempotency-key");
      check(key && key.length <= 128);
      const input = await prepare(q, r);
      const payload = { method: q.method, path: q.path, input };
      const result = await atomicFiles(db, async (t, files) => {
        const user = await one(
          t.sql`SELECT role FROM sessions WHERE id=${session} AND store_id=${demo} AND expires_at>now() FOR UPDATE`,
        );
        check(user?.role === "customer", 403, "FORBIDDEN");
        const old = await one(
          t.sql`SELECT payload,result FROM requests WHERE session_id=${session} AND key_hash=${hash(key)}`,
        );
        if (old) {
          check(isDeepStrictEqual(payload, old.payload), 409, "KEY_REUSED");
          return old.result;
        }
        const data = await execute(t, session, q, r, files);
        await t.sql`INSERT INTO requests VALUES(${session},${hash(key)},${payload},${data})`;
        return data;
      });
      r.status(status).sendData(result);
    });
  api.post(
    "/assets",
    write(
      201,
      async (q, r) => {
        await new Promise((resolve, reject) =>
          upload(q, r, (e) =>
            e
              ? reject(
                  Object.assign(e, { problem: "INVALID_UPLOAD", status: 422 }),
                )
              : resolve(),
          ),
        );
        check(q.body.kind === "hand");
        check(Object.keys(q.body).every(k => k === "kind" || k === "mode"));
        check(q.body.mode === undefined || ["demo", "verified", "live", "manual"].includes(q.body.mode));
        q.png = await normalize(q.file);
        return { digest: hash(q.file.buffer), ...(q.body.mode ? { mode: q.body.mode } : {}) };
      },
      async (t, s, q, r, files) => {
        const asset = await storeImage(t, folder, s, q.png, "hand", files);
        await t.sql`INSERT INTO demo_hands(session_id,id,fixture,photo_mode) VALUES(${s},${asset.id},false,${q.body.mode ?? null})`;
        return { hand_asset_id: asset.id, expires_at: asset.expires_at };
      },
    ),
  );
  api.get(
    "/assets",
    guard(async (q, r, s) => {
      const { rows } =
        await db.sql`SELECT a.id AS hand_asset_id,a.expires_at,h.photo_mode
        FROM assets a LEFT JOIN demo_hands h ON h.id=a.id AND h.session_id=a.session_id
        WHERE a.session_id=${s} AND a.kind='hand' AND a.deleted_at IS NULL AND a.expires_at>now()
        ORDER BY a.created_at DESC`;
      r.sendData({ items: rows });
    }),
  );
  api.delete(
    "/assets/:id",
    write(
      202,
      () => null,
      async (t, s, q) => {
        const id = q.params.id;
        const deleting = found(
          uuid.test(id) &&
            (await one(
              t.sql`SELECT id,object_key FROM assets WHERE id=${id} AND session_id=${s} AND kind='hand'`,
            )),
        );
        forgetHand(folder + "/" + deleting.object_key);
        await t.sql`UPDATE assets SET deleted_at=coalesce(deleted_at,now()) WHERE session_id=${s}
          AND (id=${id} OR source_id=${id} OR (kind='fusion_detail' AND source_id IN
            (SELECT id FROM assets WHERE session_id=${s} AND source_id=${id} AND kind='result')))`;
        await t.sql`UPDATE jobs SET status='failed',reason='ASSET_DELETED',finished_at=now(),lease_until=null WHERE hand_id=${id} AND status IN ('queued','running','uncertain')`;
        return { hand_asset_id: id, status: "revoked" };
      },
    ),
  );
  api.post(
    "/try-ons/prepare",
    guard(async (q, r) => {
      check(options.references && !Object.keys(q.body || {}).length);
      warmHand();
      r.sendData({ prepared: true });
    }),
  );
  api.post(
    "/assets/:id/locate",
    guard(async (q, r, s) => {
      const id = q.params.id;
      const asset = found(
        uuid.test(id) &&
          (await one(
            db.sql`SELECT object_key FROM assets WHERE session_id=${s} AND id=${id} AND kind='hand' AND deleted_at IS NULL AND expires_at>now()`,
          )),
      );
      try {
        const h = await detectHand(folder + "/" + asset.object_key);
        r.sendData({ count: Object.keys(h.nails).length, ...(q.body?.placement === true ? {scene:sceneOf(h)}:{}) });
      } catch (e) {
        if (e.message === "HAND_UNCLEAR") return r.fail(422, "HAND_UNCLEAR");
        return r.fail(503, "DETECTOR_UNAVAILABLE");
      }
    }),
  );
  api.get(
    "/try-ons/capabilities",
    guard(async (q, r) => {
      const { live_remaining } = await one(
        db.sql`SELECT live_remaining FROM stores WHERE id=${demo}`,
      );
      r.sendData({
        live: !!onlineProvider(options),
        fast: !!options.references,
        photo_modes: true,
        remaining: live_remaining,
        ...(options.references
          ? {
              skill: skillVersion(),
              compositor: compositor(),
              fallback: compositor() === "C" ? "B" : null,
            }
          : {}),
      });
    }),
  );
  api.post(
    "/try-ons",
    write(
      202,
      (q) => q.body,
      (t, s, q, r) => {
        if (q.body?.scenario === "live")
          check(!!onlineProvider(options), 503, "PROVIDER_DISABLED");
        if (q.body?.scenario === "fast") check(!!options.references);
        if (["fast", "live"].includes(q.body?.scenario)) r.once("finish", runner.wake);
        return enqueue(t, s, q.body, r.get("X-Trace-Id"), uuid);
      },
    ),
  );
  // Resume reads of a stored provider ID. No user-supplied platform IDs and
  // no quota reservation. An ambiguous submit without an ID stays locked.
  api.post(
    "/try-ons/:id/refresh",
    write(
      202,
      () => ({}),
      async (t, session, q) => {
        const id = q.params.id;
        found(uuid.test(id));
        const job = found(
          await one(t.sql`SELECT j.config,j.status FROM jobs j
          JOIN design_versions d ON d.id=j.version_id JOIN assets a ON a.id=j.hand_id
          WHERE j.id=${id} AND j.store_id=${demo} AND d.session_id=${session}
          AND a.session_id=${session} AND a.deleted_at IS NULL AND a.expires_at>now()
          AND j.scenario='live' FOR UPDATE OF j`),
        );
        if (job.status === "uncertain") {
          check(!!onlineProvider(options), 503, "PROVIDER_DISABLED");
          const [prefix, task] = job.config.split("/");
          check(
            prefix === onlinePrefix &&
              /^[a-zA-Z0-9_-]{5,128}$/.test(task || ""),
            409,
            "NO_TASK_ID",
          );
          await t.sql`UPDATE jobs SET status='queued',reason=null,finished_at=null,lease_until=null WHERE id=${id}`;
          job.status = "queued";
        }
        return { job_id: id, status: job.status };
      },
    ),
  );
  const query = (single) =>
    guard(async (q, r, s) => {
      const id = single ? q.params.id : q.query.design_version_id;
      found(typeof id === "string" && uuid.test(id));
      const { rows } =
        await db.sql`SELECT j.id AS job_id,j.version_id AS design_version_id,j.hand_id AS hand_asset_id,j.config,j.status,j.reason,j.created_at,
    CASE WHEN j.status='succeeded' AND a.deleted_at IS NULL AND a.expires_at>now() THEN '/api/v1/assets/'||a.id END AS result_url,
    CASE WHEN j.status='succeeded' AND a.deleted_at IS NULL AND a.expires_at>now() THEN
      (SELECT '/api/v1/assets/'||f.id FROM assets f WHERE f.source_id=a.id AND f.kind='fusion_detail'
       AND f.session_id=${s} AND f.deleted_at IS NULL AND f.expires_at>now() LIMIT 1) END AS detail_url
    FROM jobs j JOIN design_versions d ON j.version_id=d.id LEFT JOIN assets a ON j.result_id=a.id
    WHERE d.store_id=${demo} AND d.session_id=${s} AND (CASE WHEN ${single} THEN j.id ELSE j.version_id END)=${id}
    ORDER BY j.created_at DESC`;
      for (const row of rows) {
        const [kind, task, cost, fit, kept] = row.config?.split("/") || [];
        if (kind === onlinePrefix && row.status === "running")
          row.stage = runner.liveStage(row.job_id);
        if (kind === onlinePrefix && fit) {
          row.compositor = fit;
          if (fit === "fusion" && kept) row.preserved_layers = Number(kept);
          row.config = [kind, task, cost].join("/");
        }
      }
      if (single) found(rows.length);
      r.sendData(single ? rows[0] : { items: rows });
    });
  api.get("/try-ons", query(false));
  api.get("/try-ons/:id", query(true));
  return runner;
}

export async function enqueue(t, s, body, trace, uuid) {
  const {
    design_version_id: id,
    scenario = "success",
    retry_of: retry,
  } = body || {};
  check(
    typeof id === "string" &&
      uuid.test(id) &&
      Object.keys(body).every((k) =>
        ["design_version_id", "scenario", "retry_of", "consent"].includes(k),
      ),
  );
  check(
    [
      "success",
      "verified",
      "fast",
      "live",
      "slow",
      "failed",
      "uncertain",
      "permission",
      "quota",
      "retake",
    ].includes(scenario),
  );
  check(
    scenario === "live"
      ? body.consent === "aihubmix-seedream-5.5-once"
      : body.consent === undefined,
  );
  const v =
    await one(t.sql`SELECT d.hand_asset_id,d.template_snapshot FROM design_versions d JOIN assets a ON a.id=d.hand_asset_id
    WHERE d.id=${id} AND d.session_id=${s} AND d.store_id=${demo} AND a.session_id=${s} AND a.kind='hand' AND a.deleted_at IS NULL AND a.expires_at>now()`);
  found(v);
  const fusion=v.template_snapshot?.fusion;
  if (fusion) check(scenario===(fusion.live?"live":fusion.fast?"fast":"success"));
  if (scenario === "fast") {
    check(await one(t.sql`SELECT id FROM demo_hands WHERE session_id=${s}
      AND id=${v.hand_asset_id} AND NOT fixture AND coalesce(photo_mode,'live')='live'`));
  }
  let job = await one(
    t.sql`SELECT * FROM jobs WHERE version_id=${id} ORDER BY created_at DESC LIMIT 1`,
  );
  if (retry !== undefined) check(typeof retry === "string" && uuid.test(retry));
  if (!job) check(!retry);
  if (
    retry === job?.id &&
    job &&
    ["PROVIDER_DISABLED", "QUOTA_EXCEEDED"].includes(job.reason)
  )
    check(false, job.reason === "QUOTA_EXCEEDED" ? 429 : 503, job.reason);
  if (
    !job ||
    (retry === job.id && ["failed", "succeeded"].includes(job.status))
  ) {
    // Reserve one slot only on a new paid job, in the same transaction.
    if (scenario === "live") {
      const reserved = await one(
        t.sql`UPDATE stores SET live_remaining=live_remaining-1 WHERE id=${demo} AND live_remaining>0 RETURNING live_remaining`,
      );
      check(reserved, 429, "QUOTA_EXCEEDED");
    }
    const config = scenario === "live" ? onlinePrefix :
      scenario === "fast" ? "local-texture-v1" :
      scenario === "verified" ? "verified-v1" : "sample-v1";
    job =
      await one(t.sql`INSERT INTO jobs(store_id,kind,version_id,hand_id,config,scenario,trace_id)
     VALUES(${demo},'tryon',${id},${v.hand_asset_id},${config},${scenario},${trace}) RETURNING *`);
  }
  return {
    job_id: job.id,
    design_version_id: id,
    status: job.status,
    status_url: "/api/v1/try-ons/" + job.id,
  };
}
