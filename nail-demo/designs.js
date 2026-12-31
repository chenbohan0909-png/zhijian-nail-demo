import {validLayers} from "../nail-ui/public/charms.js";
import { styles } from "./references.js";
import { estimate } from "./pricing.js";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { one, demo } from "./db.js";

const positions = ["L", "R"].flatMap((side) =>
  [1, 2, 3, 4, 5].map((n) => side + n),
);
class DesignError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}
function requireValue(value, status = 422, code = "INVALID_INPUT") {
  if (!value) throw new DesignError(status, code);
  return value;
}
const found = (value) => requireValue(value, 404, "NOT_FOUND");

async function readVersion(t, session, id) {
  const version = found(
    await one(t.sql`
    SELECT id AS design_version_id,work_id,hand_asset_id,series_id,parent_id,
           revision,template_snapshot,created_at
    FROM design_versions WHERE id=${id} AND store_id=${demo} AND session_id=${session}`),
  );
  const { rows } = await t.sql`
    SELECT finger,color_id,craft_json,source,visible FROM design_fingers
    WHERE version_id=${id} ORDER BY finger`;
  return { ...version, fingers: rows };
}

async function original(t, session, { work_id, hand_asset_id }) {
  const w = found(
    await one(t.sql`
    SELECT w.name,w.template_json,p.revision,p.delta_json
    FROM works w JOIN price_rules p ON w.id=p.work_id
    WHERE w.store_id=${demo} AND w.id=${work_id} AND w.active
    ORDER BY p.revision DESC LIMIT 1`),
  );
  await t.sql`INSERT INTO demo_hands(session_id) VALUES(${session}) ON CONFLICT DO NOTHING`;
  const hand = await one(
    t.sql`SELECT h.id FROM demo_hands h LEFT JOIN assets a ON h.id=a.id
      WHERE h.session_id=${session} AND ((h.fixture AND ${hand_asset_id}='H1')
       OR (h.id::text=${hand_asset_id} AND (h.fixture OR (a.deleted_at IS NULL AND a.expires_at>now()))))`,
  );
  found(hand);
  const { rows } =
    await t.sql`SELECT code,material,hex FROM colors WHERE store_id=${demo} ORDER BY code`;
  const palette = rows.filter((c) => Object.hasOwn(w.delta_json, c.code));
  const fingers = positions.map((finger) => {
    const color_id = w.template_json[finger];
    const color = requireValue(
      palette.find((c) => c.code === color_id),
      422,
      "INVALID_COLOR",
    );
    return {
      finger,
      color_id,
      craft_json: { material: color.material },
      source: "template",
      visible: finger[0] === "L",
    };
  });
  return {
    work_id,
    hand_asset_id: hand.id,
    series_id: randomUUID(),
    parent_id: null,
    revision: 1,
    template_snapshot: {
      name: w.name,
      colors: palette,
      original: w.template_json,
      rule_revision: w.revision,
    },
    fingers,
  };
}

async function recolor(t, session, parent, { finger, color_id }) {
  const v = await readVersion(t, session, parent);
  const series = await one(
    t.sql`SELECT max(revision) AS last FROM design_versions WHERE series_id=${v.series_id}`,
  );
  return withColor({...v, parent_id: parent, revision: series.last + 1}, {finger, color_id});
}
function withColor(v, {finger, color_id}) {
  // A recolor inherits the layer placements but is not a second fusion job.
  delete v.template_snapshot.fusion;
  const target = requireValue(
    v.fingers.find((f) => f.finger === finger && f.visible),
    422,
    "INVALID_FINGER",
  );
  const color = requireValue(
    v.template_snapshot.colors.find((c) => c.code === color_id),
    422,
    "INVALID_COLOR",
  );
  requireValue(target.color_id !== color_id, 422, "COLOR_UNCHANGED");
  return {
    ...v,
    fingers: v.fingers.map((f) =>
      f !== target
        ? f
        : {
            ...f,
            color_id,
            source: "custom",
            craft_json: { ...f.craft_json, material: color.material },
          },
    ),
  };
}

async function save(t, session, v) {
  const { id } = await one(t.sql`
    INSERT INTO design_versions(store_id,session_id,work_id,hand_asset_id,series_id,parent_id,revision,template_snapshot)
    VALUES(${demo},${session},${v.work_id},${v.hand_asset_id},${v.series_id},${v.parent_id},${v.revision},${v.template_snapshot})
    RETURNING id`);
  for (const f of v.fingers) {
    await t.sql`INSERT INTO design_fingers(version_id,finger,color_id,craft_json,source,visible)
      VALUES(${id},${f.finger},${f.color_id},${f.craft_json},${f.source},${f.visible})`;
  }
  const result = await readVersion(t, session, id);
  if (result.fingers.length !== positions.length)
    throw Error("Incomplete design");
  return result;
}

export function registerDesigns(api, db, { uuid, hash }) {
  const route = (handler) => async (q, r) => {
    if (q.session.role !== "customer") return r.fail(403, "FORBIDDEN");
    try {
      if (q.params.id !== undefined) found(uuid.test(q.params.id));
      await handler(q, r);
    } catch (e) {
      if (e instanceof DesignError) return r.fail(e.status, e.message);
      throw e;
    }
  };
  api.get(
    "/designs",
    route(async (q, r) => {
      const { rows } = await db.sql`
      SELECT d.id AS design_version_id,d.series_id,d.parent_id,d.revision,d.work_id,d.created_at,
        last_job.status AS live_status, last_job.scenario AS tryon_mode
      FROM design_versions d LEFT JOIN LATERAL (
        SELECT j.status,j.scenario FROM jobs j WHERE j.version_id=d.id AND j.scenario IN ('live','fast')
        ORDER BY j.created_at DESC LIMIT 1
      ) AS last_job ON true
      WHERE d.store_id=${demo} AND d.session_id=${q.session.id}
      ORDER BY d.created_at DESC,d.revision DESC`;
      r.sendData({ items: rows });
    }),
  );
  api.get(
    "/designs/:id",
    route(async (q, r) => {
      const version = await readVersion(db, q.session.id, q.params.id);
      const { rows } =
        await db.sql`SELECT id AS estimate_id,version_id AS design_version_id,rule_revision,removal_state,lines,pending,known_cents,total_cents,created_at FROM estimates WHERE version_id=${version.design_version_id} ORDER BY created_at DESC`;
      r.sendData({ ...version, estimates: rows });
    }),
  );
  const write = (pricing = false, shaping = false, decorating = false) =>
    route(async (q, r) => {
      const key = q.get("idempotency-key"),
        session = q.session.id,
        parent = q.params.id ?? null;
      requireValue(
        key &&
          key.length <= 128 &&
          q.body &&
          Object.keys(q.body).length ===
            (shaping || decorating ? 1 : 2 + (!pricing && q.body.shape ? 1 : 0) + (!parent && !pricing && q.body.finger ? 2 : 0)),
      );
      if (shaping || (!pricing && q.body.shape))
        requireValue(
          ["原甲", "方圆", "圆形", "杏仁", "椭圆", "方形"].includes(
            q.body.shape,
          ),
        );
      const payload = {
        action: decorating ? "charms" : pricing
          ? "estimate"
          : shaping
            ? "shape"
            : parent
              ? "recolor"
              : "create",
        parent,
        body: q.body,
      };
      const result = await db.transaction(async (t) => {
        const current = await one(
          t.sql`SELECT role FROM sessions WHERE id=${session} AND store_id=${demo} FOR UPDATE`,
        );
        requireValue(current?.role === "customer", 403, "FORBIDDEN");
        const old = await one(
          t.sql`SELECT payload,result FROM requests WHERE session_id=${session} AND key_hash=${hash(key)}`,
        );
        if (old) {
          requireValue(
            isDeepStrictEqual(old.payload, payload),
            409,
            "KEY_REUSED",
          );
          return old.result;
        }
        let data;
        if (pricing) {
          const { design_version_id, removal_state } = q.body;
          requireValue(
            typeof design_version_id === "string" &&
              uuid.test(design_version_id) &&
              ["unknown", "none", "required"].includes(removal_state),
          );
          data = await estimate(
            t,
            await readVersion(t, session, design_version_id),
            removal_state,
          );
        } else {
          if (!parent)
            requireValue(
              typeof q.body.work_id === "string" &&
                uuid.test(q.body.work_id) &&
                typeof q.body.hand_asset_id === "string",
            );
          if (decorating) {
            const layers = q.body.charms;
            requireValue(validLayers(layers));
            const version = await readVersion(t,session,parent);
            const snap=version.template_snapshot;
            requireValue(styles.some(s=>s.name===snap.name));
            const source=found(await one(t.sql`SELECT j.id,j.scenario FROM jobs j JOIN assets a ON a.id=j.result_id
              WHERE j.version_id=${parent} AND j.status='succeeded' AND j.hand_id=${version.hand_asset_id}
              AND a.session_id=${session} AND a.deleted_at IS NULL AND a.expires_at>now()
              ORDER BY j.created_at DESC LIMIT 1`));
            requireValue(["success","live","fast"].includes(source.scenario));
            const previous=snap.charms??[];
            snap.charms=[...previous,...layers];
            requireValue(validLayers(snap.charms));
            snap.fusion={job:source.id,from:previous.length,live:source.scenario==="live",
              ...(source.scenario==="fast" ? {fast:true} : {})};
            const {last}=await one(t.sql`SELECT max(revision) AS last FROM design_versions WHERE series_id=${version.series_id}`);
            data=await save(t,session,{...version,parent_id:parent,revision:last+1});
          } else if (shaping) {
            const version = await readVersion(t, session, parent);
            const { last } = await one(
              t.sql`SELECT max(revision) AS last FROM design_versions WHERE series_id=${version.series_id}`,
            );
            requireValue(
              (version.template_snapshot.shape ?? (styles.some(s => s.name === version.template_snapshot.name) ? "参考款" : "原甲")) !== q.body.shape,
            );
            version.template_snapshot.shape = q.body.shape;
            delete version.template_snapshot.fusion;
            data = await save(t, session, {
              ...version,
              parent_id: parent,
              revision: last + 1,
            });
          } else {
            const version = parent
              ? await recolor(t, session, parent, q.body)
              : await original(t, session, q.body);
            if (q.body.shape)
              version.template_snapshot.shape = q.body.shape;
            delete version.template_snapshot.fusion;
            data = await save(t, session, !parent && q.body.finger ? withColor(version, q.body) : version);
          }
        }
        await t.sql`INSERT INTO requests VALUES(${session},${hash(key)},${payload},${data})`;
        return data;
      });
      r.status(201).sendData(result);
    });
  api.post("/estimates", write(true));
  api.post("/designs", write());
  api.post("/designs/:id/shape", write(false, true));
  api.post("/designs/:id/colors", write());
  api.post("/designs/:id/charms", write(false,false,true));
}
export { original, readVersion, recolor, save, DesignError };
