import { styles } from "./references.js";
import { registerAgent } from "./agent.js";
import { registerInquiries } from "./inquiries.js";
import { installTryons } from "./tryons.js";
import { registerDesigns } from "./designs.js";
import express from "express";
import cookies from "cookie-parser";
import { randomUUID, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { open, one, demo } from "./db.js";
const hash = (s) => createHash("sha256").update(s).digest("hex");
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const messages = {
  401: "会话过期",
  403: "无权操作",
  404: "资源不存在",
  409: "幂等键已用于其他参数",
  422: "参数不正确",
  429: "额度不足",
  503: "服务暂不可用",
  500: "服务异常",
};
export async function start(
  root,
  port = 4317,
  log = console.log,
  options = {},
) {
  const storage = await open(root);
  const { db } = storage;
  await storage.init(false, options.references);
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Frame-Options", "DENY");
    res.set("X-Content-Type-Options", "nosniff");
    const trace_id = randomUUID();
    res.set("X-Trace-Id", trace_id);
    res.sendData = (data) => res.json({ ...data, trace_id });
    res.fail = (n, code) =>
      res.status(n).sendData({
        error: { code, message: messages[n], retryable: n === 500 },
      });
    res.on("finish", () =>
      log(
        JSON.stringify({
          trace_id,
          method: req.method,
          route: req.route?.path || "other",
          status: res.statusCode,
        }),
      ),
    );
    if (req.headers.host !== origin.slice(7)) return res.fail(403, "FORBIDDEN");
    next();
  });
  app.get("/assistant.js", (_, r) =>
    r.sendFile(fileURLToPath(new URL("assistant.js", import.meta.url))),
  );
  app.get("/consult.js", (_, r) =>
    r.sendFile(fileURLToPath(new URL("consult.js", import.meta.url))),
  );
  app.get("/fitting.js", (_, r) =>
    r.sendFile(fileURLToPath(new URL("fitting.js", import.meta.url))),
  );
  app.get("/", (_, r) =>
    r.sendFile(fileURLToPath(new URL("index.html", import.meta.url))),
  );
  app.use(cookies(), express.json({ limit: "8kb" }));
  const api = express.Router();
  app.use("/api/v1", api);
  api.use(async (q, r, next) => {
    let token = q.cookies.nail;
    if (token)
      q.session = await one(
        db.sql`select id,role,expires_at from sessions where token_hash=${hash(token)} and store_id=${demo} and expires_at>now()`,
      );
    if (!q.session) {
      if (q.path != "/demo/bootstrap" || q.method !== "GET")
        return r.fail(401, "SESSION_EXPIRED");
      token = randomUUID();
      q.session = await one(
        db.sql`insert into sessions(store_id,token_hash) values(${demo},${hash(token)}) returning id,role,expires_at`,
      );
      r.cookie("nail", token, {
        httpOnly: true,
        sameSite: "strict",
        secure: true,
        path: "/",
      });
    }
    q.csrf = hash("csrf:" + token);
    if (
      q.method !== "GET" &&
      (q.get("origin") !== origin || q.get("x-csrf-token") !== q.csrf)
    )
      return r.fail(403, "FORBIDDEN");
    next();
  });
  api.get("/demo/bootstrap", (q, r) =>
    r.sendData({ csrf: q.csrf, role: q.session.role }),
  );
  api.post("/demo/sessions", async (q, r) => {
    const key = q.get("idempotency-key"),
      role = q.body?.role;
    if (
      !key ||
      key.length > 128 ||
      !["merchant", "customer"].includes(role) ||
      Object.keys(q.body).length !== 1
    )
      return r.fail(422, "INVALID_INPUT");
    const id = q.session.id;
    const result = await db.transaction(async (t) => {
      const old = await one(
        t.sql`select payload,result from requests where session_id=${id} and key_hash=${hash(key)}`,
      );
      if (old) return old.payload.role === role ? old.result : null;
      const data = {
        role,
        store_id: demo,
        store_name: "指间造物",
        expires_at: q.session.expires_at.toISOString(),
      };
      await t.sql`update sessions set role=${role} where id=${id}`;
      await t.sql`insert into requests values(${id},${hash(key)},${{ role }},${data})`;
      return data;
    });
    return result ? r.sendData(result) : r.fail(409, "KEY_REUSED");
  });
  api.use((q, r, next) =>
    q.session.role ? next() : r.fail(401, "SESSION_EXPIRED"),
  );
  const runner = installTryons(api, storage, { hash, uuid, ...options });
  registerDesigns(api, db, { uuid, hash });
  registerAgent(api, db, { uuid, hash }, options);
  api.get("/works", async (q, r) => {
    const { cursor, limit = "12" } = q.query;
    if (
      typeof limit !== "string" ||
      !/^([1-9]|[1-4]\d|50)$/.test(limit) ||
      (cursor !== undefined &&
        (typeof cursor !== "string" || !uuid.test(cursor)))
    )
      return r.fail(422, "INVALID_INPUT");
    let pos = 0;
    if (cursor) {
      const prev = await one(
        db.sql`select position from works where store_id=${demo} and active and id=${cursor}`,
      );
      if (!prev) return r.fail(404, "NOT_FOUND");
      pos = prev.position;
    }
    const { rows } =
      await db.sql`select w.id as work_id,w.name,w.position=3 as recommended,w.template_json as fingers,p.revision,p.base_cents,p.duration_min,p.removal_json,
      (select json_agg(json_build_object('color_id',code,'material',material,'hex',hex,'delta_cents',case when (p.removal_json->>'colors_included')::boolean then '0'::jsonb else p.delta_json->code end) order by code) from colors where store_id=w.store_id and p.delta_json ? code) as colors
      from works w join lateral(select * from price_rules where work_id=w.id order by revision desc limit 1)p on true
      where w.store_id=${demo} and active and position>${pos} order by position limit ${Number(limit) + 1}`;
    const more = rows.length > Number(limit);
    if (more) rows.pop();
    for (const w of rows) {
      w.cover_hex = w.colors.find((c) => c.color_id === w.fingers.L1).hex;
      if (options.references) {
        const { file, craft, description } = styles.find(
          (x) => x.name === w.name,
        );
        Object.assign(w, { file, craft, description, cover: file });
        continue;
      }
      const shapes = [0, 1, 2, 3, 4]
        .map(
          (i) =>
            `<rect x="${20 + i * 54}" y="${30 + Math.abs(2 - i) * 7}" width="42" height="92" rx="21" fill="${w.cover_hex}"/>`,
        )
        .join("");
      w.cover =
        "data:image/svg+xml;base64," +
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 170">${shapes}</svg>`,
        ).toString("base64");
    }
    r.sendData({
      role: q.session.role,
      items: rows,
      cursor: more ? rows.at(-1).work_id : null,
    });
  });
  registerInquiries(api, db, { hash, uuid });
  api.get("/assets/:id", async (q, r) => {
    if (q.session.role !== "customer") return r.fail(403, "FORBIDDEN");
    const a =
      uuid.test(q.params.id) &&
      (await one(
        db.sql`select object_key from assets where id=${q.params.id} and session_id=${q.session.id} and expires_at>now() and deleted_at is null`,
      ));
    if (!a) return r.fail(404, "NOT_FOUND");
    r.type("png").sendFile(a.object_key, {
      root: storage.folder,
      dotfiles: "allow",
    });
  });
  app.use((q, r) => r.fail(404, "NOT_FOUND"));
  app.use((e, q, r, next) =>
    e.status === 404
      ? r.fail(404, "NOT_FOUND")
      : e.status === 400 || e.status === 413
        ? r.fail(422, "INVALID_INPUT")
        : r.fail(500, "INTERNAL"),
  );
  const server = app.listen(port, "127.0.0.1");
  await new Promise((resolve, reject) =>
    server.once("listening", resolve).once("error", reject),
  );
  const origin = "http://127.0.0.1:" + server.address().port;
  return {
    ...storage,
    runner,
    origin,
    stop: async () => {
      await new Promise((resolve) => server.close(resolve));
      await runner.stop();
      await storage.close();
    },
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const service = await start();
  console.log(service.origin);
  for (const sig of ["SIGINT", "SIGTERM"])
    process.once(sig, () => service.stop());
}
