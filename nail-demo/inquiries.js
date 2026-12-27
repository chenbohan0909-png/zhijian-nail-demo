import { productionNotes } from "../nail-ui/public/charms.js";
import { one, demo } from "./db.js";
import { isDeepStrictEqual } from "node:util";
const check = (ok, status = 422, code = "INVALID_INPUT") => {
  if (!ok) throw Object.assign(Error(code), { status, problem: code });
};
const found = (x) => {
  check(x, 404, "NOT_FOUND");
  return x;
};
const stale = (x) => check(x, 409, "STALE_PREVIEW");
const only = (obj, keys) =>
  check(
    obj &&
      typeof obj === "object" &&
      !Array.isArray(obj) &&
      Object.keys(obj).every((k) => keys.includes(k)),
  );
const validText = (x) =>
  typeof x === "string" && x.trim().length > 0 && x.length <= 240;
const amount = (x) => Number.isSafeInteger(x) && x >= 0 && x <= 2147483647;
const id = (x) =>
  typeof x === "string" &&
  /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);

async function slots(t, s) {
  const { rows } =
    await t.sql`SELECT b.*,v.hand_asset_id,v.work_id,v.revision AS version_no,v.template_snapshot->>'name' AS name,v.template_snapshot->>'shape' AS shape,v.template_snapshot->'charms' AS charms,
 e.lines,e.pending,e.known_cents,e.total_cents,e.removal_state,
 CASE WHEN a.deleted_at IS NULL AND a.expires_at>now() THEN '/api/v1/assets/'||a.id END AS result_url
 FROM saved_slots b JOIN design_versions v ON b.version_id=v.id
 JOIN estimates e ON b.estimate_id=e.id JOIN jobs j ON j.id=b.job_id JOIN assets a ON a.id=j.result_id
 WHERE b.session_id=${s} AND v.session_id=${s} AND v.store_id=${demo} ORDER BY slot`;
  for (const row of rows) {
    delete row.session_id;
    if (!row.charms) delete row.charms;
    if (!row.shape) delete row.shape;
    row.fingers = (
      await t.sql`SELECT finger,color_id,craft_json->>'material' AS material,source FROM design_fingers WHERE version_id=${row.version_id} ORDER BY finger`
    ).rows;
  }
  return rows;
}
const sameHand = (rows) => new Set(rows.map((r) => r.hand_asset_id)).size <= 1;
async function save(t, s, q) {
  const slot = q.params.slot,
    b = q.body;
  only(b, [
    "version_id",
    "job_id",
    "estimate_id",
    "expected_revision",
    "confirmed",
  ]);
  check(
    ["A", "B"].includes(slot) &&
      [b.version_id, b.job_id, b.estimate_id].every(id) &&
      amount(b.expected_revision),
  );
  const items = await slots(t, s);
  const old = items.find((r) => r.slot === slot);
  check((old?.revision ?? 0) === b.expected_revision, 409, "SLOT_CONFLICT");
  check(!old || b.confirmed === true, 409, "REPLACE_CONFIRMATION");
  check(
    !items.some((r) => r.slot !== slot && r.version_id === b.version_id),
    409,
    "DUPLICATE_VERSION",
  );
  found(
    await one(t.sql`SELECT v.id FROM design_versions v JOIN jobs j ON j.version_id=v.id JOIN estimates e ON e.version_id=v.id JOIN assets a ON a.id=j.result_id
 WHERE v.id=${b.version_id} AND v.store_id=${demo} AND v.session_id=${s}
 AND j.id=${b.job_id} AND j.status='succeeded' AND j.hand_id=v.hand_asset_id AND e.id=${b.estimate_id}
 AND a.session_id=${s} AND a.deleted_at IS NULL AND a.expires_at>now()`),
  );
  return one(t.sql`INSERT INTO saved_slots VALUES(${s},${slot},${b.expected_revision + 1},${b.version_id},${b.job_id},${b.estimate_id})
 ON CONFLICT(session_id,slot) DO UPDATE SET revision=excluded.revision,version_id=excluded.version_id,job_id=excluded.job_id,estimate_id=excluded.estimate_id RETURNING slot,revision`);
}
async function preview(t, s, q) {
  const b = q.body;
  only(b, ["items", "requirements"]);
  check(
    Array.isArray(b.items) && [1, 2].includes(b.items.length),
    422,
    "ITEM_LIMIT",
  );
  const req = b.requirements ?? {};
  only(req, ["removal_state"]);
  check(
    req.removal_state === undefined ||
      ["unknown", "none", "required"].includes(req.removal_state),
  );
  const saved = await slots(t, s);
  const chosen = b.items.map((i) => {
    only(i, ["version_id", "estimate_id"]);
    return found(
      saved.find(
        (r) => r.version_id === i.version_id && r.estimate_id === i.estimate_id,
      ),
    );
  });
  check(
    new Set(chosen.map((r) => r.slot)).size === chosen.length,
    422,
    "ITEM_LIMIT",
  );
  check(sameHand(chosen), 422, "DIFFERENT_HAND");
  const snapshot = chosen.map((r) => {
    check(
      !req.removal_state || req.removal_state === r.removal_state,
      422,
      "REMOVAL_MISMATCH",
    );
    return {
      version_id: r.version_id,
      estimate_id: r.estimate_id,
      view: {
        work: r.name,
        version: "V" + r.version_no,
        fingers: r.fingers,
        requirements: {
          removal_state: r.removal_state,
          ...(r.charms?.length?{charms:productionNotes(r.charms)}:{}),
          ...(r.shape ? { shape: r.shape } : {}),
        },
      },
    };
  });
  const row = await one(
    t.sql`INSERT INTO inquiry_previews(session_id,snapshot) VALUES(${s},${snapshot}) RETURNING id AS preview_id,expires_at`,
  );
  return { ...row, merchant_view: snapshot.map((i) => i.view) };
}
async function submit(t, s, q) {
  const b = q.body;
  only(b, ["preview_id", "confirmed"]);
  check(b.confirmed === true && id(b.preview_id));
  const p = found(
    await one(
      t.sql`SELECT *,expires_at>now() AS live FROM inquiry_previews WHERE id=${b.preview_id} AND session_id=${s} FOR UPDATE`,
    ),
  );
  stale(!p.invalidated && p.live);
  const existing = await one(
    t.sql`SELECT id AS inquiry_id,public_no FROM inquiries WHERE preview_id=${p.id}`,
  );
  if (existing) {
    const { rows } =
      await t.sql`SELECT id FROM inquiry_items WHERE inquiry_id=${existing.inquiry_id} ORDER BY position`;
    return { ...existing, item_ids: rows.map((r) => r.id) };
  }
  stale(!p.used_at && [1, 2].includes(p.snapshot.length));
  const row = await one(
    t.sql`INSERT INTO inquiries(store_id,session_id,preview_id) VALUES(${demo},${s},${p.id}) RETURNING id AS inquiry_id,public_no`,
  );
  const item_ids = [];
  for (const item of p.snapshot) {
    const x =
      await one(t.sql`INSERT INTO inquiry_items(inquiry_id,position,version_id,estimate_id,merchant_snapshot)
  VALUES(${row.inquiry_id},${item_ids.length + 1},${item.version_id},${item.estimate_id},${item.view}) RETURNING id`);
    item_ids.push(x.id);
  }
  await t.sql`UPDATE inquiry_previews SET used_at=now() WHERE id=${p.id}`;
  return { ...row, item_ids };
}
async function reply(t, s, q) {
  const item = q.params.item;
  found(id(item));
  const row = found(
    await one(
      t.sql`SELECT i.id,i.inquiry_id FROM inquiry_items i JOIN inquiries a ON i.inquiry_id=a.id WHERE i.id=${item} AND a.store_id=${demo} FOR UPDATE`,
    ),
  );
  const b = q.body;
  const fields = {
    can_make: ["price_cents", "duration_min", "preference_note"],
    adjust: ["suggestion", "fee_note"],
    cannot_make: ["reason"],
  };
  check(["can_make", "adjust", "cannot_make"].includes(b?.decision));
  only(b, [
    "decision",
    "recommended_work_id",
    ...fields[b.decision],
    ...(b.decision === "cannot_make" ? ["price_cents"] : []),
  ]);
  if (b.decision === "can_make")
    check(
      amount(b.price_cents) && amount(b.duration_min) && b.duration_min > 0,
    );
  if ("preference_note" in b) check(validText(b.preference_note));
  if (b.decision === "adjust")
    check(validText(b.suggestion) && validText(b.fee_note));
  if (b.decision === "cannot_make")
    check(validText(b.reason) && b.price_cents == null);
  if (b.recommended_work_id != null)
    found(
      id(b.recommended_work_id) &&
        (await one(
          t.sql`SELECT id FROM works WHERE id=${b.recommended_work_id} AND store_id=${demo} AND active`,
        )),
    );
  await t.sql`UPDATE inquiries SET selected_reply_id=null WHERE id=${row.inquiry_id} AND selected_reply_id IN (SELECT id FROM replies WHERE item_id=${item})`;
  const saved = await one(t.sql`INSERT INTO replies(item_id,revision,decision,price_cents,duration_min,suggestion,fee_note,reason,recommended_work_id,preference_note)
 VALUES(${item},(SELECT coalesce(max(revision),0)+1 FROM replies WHERE item_id=${item}),${b.decision},${b.price_cents ?? null},${b.duration_min ?? null},${b.suggestion ?? null},${b.fee_note ?? null},${b.reason ?? null},${b.recommended_work_id ?? null},${b.preference_note?.trim() ?? null}) RETURNING id AS reply_id,revision`);
  if (b.preference_note)
    await t.sql`UPDATE inquiries SET preferred_reply_id=${saved.reply_id} WHERE id=${row.inquiry_id}`;
  else
    await t.sql`UPDATE inquiries SET preferred_reply_id=null WHERE id=${row.inquiry_id} AND preferred_reply_id IN (SELECT id FROM replies WHERE item_id=${item})`;
  return saved;
}
async function select(t, s, q) {
  only(q.body, ["reply_id"]);
  const rid = q.body.reply_id,
    no = q.params.no;
  found(id(no) && id(rid));
  const valid =
    await one(t.sql`SELECT r.id FROM replies r JOIN inquiry_items i ON r.item_id=i.id JOIN inquiries a ON a.id=i.inquiry_id
 WHERE a.store_id=${demo} AND a.session_id=${s} AND a.id=${no} AND r.id=${rid} AND r.decision='can_make'
 AND NOT EXISTS(SELECT 1 FROM replies newer WHERE newer.item_id=i.id AND newer.revision>r.revision)`);
  check(valid, 422, "INVALID_REPLY");
  return one(
    t.sql`UPDATE inquiries SET selected_reply_id=${rid} WHERE id=${no} RETURNING selected_reply_id`,
  );
}
async function list(t, s, q, merchant) {
  const { cursor, limit = "20" } = q.query;
  check(
    typeof limit === "string" &&
      /^([1-9]|[1-4]\d|50)$/.test(limit) &&
      (!cursor || id(cursor)),
  );
  const { rows } = await t.sql`WITH visible AS (
 SELECT a.id,a.public_no,a.created_at,count(i.id)::int AS total,
 count(i.id) FILTER(WHERE EXISTS(SELECT 1 FROM replies r WHERE r.item_id=i.id))::int AS replied
 FROM inquiries a JOIN inquiry_items i ON a.id=i.inquiry_id WHERE a.store_id=${demo} AND (${merchant} OR a.session_id=${s}) GROUP BY a.id)
 SELECT * FROM visible WHERE ${!cursor} OR (created_at,public_no)<(SELECT created_at,public_no FROM visible WHERE public_no=${cursor || null})
 ORDER BY created_at DESC,public_no DESC LIMIT ${Number(limit) + 1}`;
  const more = rows.length > Number(limit);
  if (more) rows.pop();
  return {
    items: rows.map(({ id, ...row }) =>
      merchant ? row : { ...row, inquiry_id: id },
    ),
    cursor: more ? rows.at(-1).public_no : null,
  };
}
async function detail(t, s, q, merchant) {
  const no = q.params.no;
  found(id(no));
  const a = found(
    await one(t.sql`SELECT id,public_no,selected_reply_id,preferred_reply_id FROM inquiries WHERE store_id=${demo} AND
 ((${merchant} AND public_no=${no}) OR (${!merchant} AND session_id=${s} AND id=${no}))`),
  );
  const { rows } =
    await t.sql`SELECT i.id,i.merchant_snapshot,i.version_id,v.hand_asset_id FROM inquiry_items i JOIN design_versions v ON v.id=i.version_id WHERE i.inquiry_id=${a.id} ORDER BY position`;
  const items = [];
  for (const row of rows) {
    const history =
      await t.sql`SELECT id AS reply_id,revision,decision,price_cents,duration_min,reason,suggestion,fee_note,recommended_work_id,CASE WHEN id=${a.preferred_reply_id}::uuid THEN preference_note END AS preference_note FROM replies WHERE item_id=${row.id} ORDER BY revision DESC`;
    items.push({
      item_id: row.id,
      ...row.merchant_snapshot,
      replies: history.rows,
      ...(merchant
        ? {}
        : { version_id: row.version_id, hand_asset_id: row.hand_asset_id }),
    });
  }
  return {
    public_no: a.public_no,
    items,
    ...(merchant ? {} : { selected_reply_id: a.selected_reply_id }),
  };
}
export function registerInquiries(api, db, { hash }) {
  function route(method, path, status, handler) {
    const merchant = path.startsWith("/merchant/");
    api[method](path, async (q, r) => {
      const s = q.session.id;
      try {
        const data = await db.transaction(async (t) => {
          const current = await one(
            t.sql`SELECT role FROM sessions WHERE id=${s} AND store_id=${demo} AND expires_at>now() FOR UPDATE`,
          );
          check(
            current?.role === (merchant ? "merchant" : "customer"),
            403,
            "FORBIDDEN",
          );
          if (method === "get") return handler(t, s, q, merchant);
          const key = q.get("idempotency-key");
          check(key && key.length <= 128 && q.body);
          const payload = { method, path: q.path, body: q.body };
          const old = await one(
            t.sql`SELECT payload,result FROM requests WHERE session_id=${s} AND key_hash=${hash(key)}`,
          );
          if (old) {
            check(isDeepStrictEqual(payload, old.payload), 409, "KEY_REUSED");
            return old.result;
          }
          const result = await handler(t, s, q);
          await t.sql`INSERT INTO requests VALUES(${s},${hash(key)},${payload},${result})`;
          return result;
        });
        r.status(status).sendData(data);
      } catch (e) {
        if (e.problem) return r.fail(e.status, e.problem);
        throw e;
      }
    });
  }
  route("put", "/slots/:slot", 200, save);
  route("get", "/comparison", 200, comparison);
  route("post", "/inquiry-previews", 201, preview);
  route("post", "/inquiries", 201, submit);
  route("post", "/inquiries/:no/selection", 200, select);
  route("post", "/merchant/items/:item/replies", 201, reply);
  for (const base of ["/inquiries", "/merchant/inquiries"]) {
    route("get", base, 200, list);
    route("get", base + "/:no", 200, detail);
  }
}

export { preview };
export async function comparison(t, s) {
  const items = await slots(t, s),
    comparable = sameHand(items);
  if (!comparable) for (const i of items) delete i.result_url;
  const differences =
    comparable && items.length === 2
      ? items[0].fingers
          .filter((f, i) => f.color_id !== items[1].fingers[i].color_id)
          .map((f) => f.finger)
      : [];
  return { items, comparable, differences };
}
