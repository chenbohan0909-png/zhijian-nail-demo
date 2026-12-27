import { randomUUID } from "node:crypto";
import { one, demo } from "./db.js";
import {
  original,
  readVersion,
  recolor,
  save,
  DesignError,
} from "./designs.js";
import { estimate } from "./pricing.js";
import { enqueue } from "./tryons.js";
import { comparison, preview } from "./inquiries.js";
import { parseInstruction } from "./intent.js";

const scopes = {
  main: [
    "search_designs",
    "analyze_hand",
    "analyze_design",
    "edit_nail",
    "calculate_price",
    "generate_try_on",
    "validate_result",
    "compare_designs",
    "preview_inquiry",
  ],
  child: ["generate_try_on"],
};
export function permitted(scope, tool) {
  return scopes[scope]?.includes(tool) === true;
}
const need = (message, extra = {}) => ({
  status: "needs_input",
  message,
  ...extra,
});
const failed = (message) => ({ status: "failed", message });
const check = (x, status = 422, problem = "INVALID_INPUT") => {
  if (!x) throw Object.assign(Error(problem), { status, problem });
};
const supported = [
  "try_work",
  "change_color",
  "compare",
  "save",
  "preview",
  "unknown",
  "unsupported",
  "denied",
];
function parse(b) {
  if (
    Object.keys(b).some(
      (k) =>
        ![
          "instruction",
          "design_version_id",
          "intent",
          "args",
          "clarification_id",
        ].includes(k),
    )
  )
    return { intent: "denied" };
  if ("instruction" in b) {
    if (
      b.intent ||
      b.args ||
      typeof b.instruction !== "string" ||
      b.instruction.length > 120
    )
      return { intent: "denied" };
    return parseInstruction(b.instruction);
  }
  const args = b.args ?? {};
  if (
    !supported.includes(b.intent) ||
    typeof args !== "object" ||
    Object.keys(args).some((k) => !["finger", "color_id", "name"].includes(k))
  )
    return { intent: "denied" };
  if (Object.values(args).some((x) => typeof x !== "string"))
    return { intent: "denied" };
  if (
    (args.finger && !/^[LR][1-5]$/.test(args.finger)) ||
    (args.color_id && !/^S\d\d$/.test(args.color_id))
  )
    return { intent: "denied" };
  return { intent: b.intent, ...args };
}
async function event(t, id, tool, summary, ms, code) {
  await t.sql`INSERT INTO agent_events(task_id,tool,summary,elapsed_ms,code) VALUES(${id},${tool},${summary},${Math.round(ms)},${code})`;
}
// The executor gets one bound capability, never SQL, cookies, or arbitrary tool dispatch.
export async function renderExecutor(call) {
  return call("generate_try_on");
}
async function workflow(t, s, b, plan, task, trace, uuid, options) {
  const logged = async (id, scope, tool, fn, summary = {}) => {
    if (!permitted(scope, tool)) {
      await event(t, id, "permission_check", {}, 0, "FORBIDDEN");
      return { error: "FORBIDDEN" };
    }
    const start = performance.now();
    const output = await fn();
    await event(t, id, tool, summary, performance.now() - start, "OK");
    return output;
  };
  const tool = (...args) => logged(task, "main", ...args);
  const { intent, finger, color_id } = plan;
  if (intent === "denied") {
    await event(t, task, "permission_check", {}, 0, "FORBIDDEN");
    return failed("无权读取照片、修改定价或代为提交询价。");
  }
  if (intent === "unsupported")
    return failed("暂不支持改甲型或加饰品，请使用单指换色。");
  if (intent === "unknown")
    return need("请说明要试戴的款式、换色指位和色号，或使用手动操作。");
  if (["compare", "save", "preview"].includes(intent)) {
    const pair = await tool("compare_designs", () => comparison(t, s));
    if (intent === "save")
      return need("请在对比面板中选择保存位置并确认。", { action: "compare" });
    if (!pair.items.length)
      return need("请先生成试戴样例，再手动保存到 A 或 B。", {
        action: "compare",
      });
    if (!pair.comparable)
      return need("两张手照不同，请在对比面板单独选择。", {
        action: "compare",
      });
    if (intent === "compare")
      return {
        status: "succeeded",
        action: "compare",
        differences: pair.differences,
        amounts: pair.items.map((i) => ({
          slot: i.slot,
          known_cents: i.known_cents,
          total_cents: i.total_cents,
          pending: i.pending,
        })),
      };
    const items = pair.items.map(({ version_id, estimate_id }) => ({
      version_id,
      estimate_id,
    }));
    const data = await tool(
      "preview_inquiry",
      () => preview(t, s, { body: { items } }),
      { count: items.length },
    );
    return {
      status: "succeeded",
      action: "preview",
      preview: data,
      message: "仅生成预览，尚未发送。",
    };
  }
  let v;
  if (intent === "change_color") {
    if (!b.design_version_id) return need("请先选择款式。");
    const base = await tool("analyze_design", () =>
      readVersion(t, s, b.design_version_id),
    );
    if (!finger || !color_id)
      return need("请选择一个可见指位和明确色号。", {
        choices: {
          fingers: base.fingers.filter((f) => f.visible).map((f) => f.finger),
          colors: base.template_snapshot.colors.map((c) => c.code),
        },
      });
    if (!base.fingers.some((f) => f.visible && f.finger === finger))
      return need("只能修改照片中可见的单指。");
    if (!base.template_snapshot.colors.some((c) => c.code === color_id))
      return need("该款没有这个色号，请从色卡选择。");
    if (base.fingers.find((f) => f.finger === finger).color_id === color_id)
      return need("该指已是这个颜色，请选其他色号。");
    v = await tool(
      "edit_nail",
      async () =>
        save(
          t,
          s,
          await recolor(t, s, b.design_version_id, { finger, color_id }),
        ),
      { finger, color_id },
    );
  } else {
    if (typeof plan.name !== "string" || plan.name.length > 24)
      return need("请指定本店作品。");
    const work = await tool("search_designs", () =>
      one(
        t.sql`SELECT id FROM works WHERE store_id=${demo} AND active AND name=${plan.name}`,
      ),
    );
    if (!work) return need("请从本店在售作品中选择。");
    const hand = await tool("analyze_hand", () =>
      one(
        t.sql`SELECT id FROM assets WHERE session_id=${s} AND kind='hand' AND deleted_at IS NULL AND expires_at>now() ORDER BY created_at DESC LIMIT 1`,
      ),
    );
    if (!hand) return need("请先上传左手照。");
    v = await tool("analyze_design", async () =>
      save(
        t,
        s,
        await original(t, s, { work_id: work.id, hand_asset_id: hand.id }),
      ),
    );
  }
  const version = v.design_version_id;
  const price = await tool("calculate_price", () => estimate(t, v, "unknown"), {
    removal_state: "unknown",
  });
  const result = {
    design_version_id: version,
    estimate_id: price.estimate_id,
    known_cents: price.known_cents,
    total_cents: price.total_cents,
    warnings: ["REMOVAL_UNKNOWN"],
  };
  const hand = await tool("analyze_hand", () =>
    one(
      t.sql`SELECT id FROM assets WHERE session_id=${s} AND id=${v.hand_asset_id} AND kind='hand' AND deleted_at IS NULL AND expires_at>now()`,
    ),
  );
  if (!hand)
    return need("已换色并试算。此版本无有效手照，未提交试戴。", result);
  const child = options.child ?? process.env.NAIL_CHILD === "1";
  const owner = child ? randomUUID() : task;
  if (child)
    await t.sql`INSERT INTO agent_tasks(id,store_id,session_id,parent_task_id,trace_id,intent,attempts,status,version_id,result) VALUES(${owner},${demo},${s},${task},${trace},'render',1,'queued',${version},'{}')`;
  const scope = child ? "child" : "main";
  let sent;
  const call = async (name, ...args) => {
    if (name !== "generate_try_on" || args.length || !permitted(scope, name)) {
      await event(t, owner, "permission_check", {}, 0, "FORBIDDEN");
      return { error: "FORBIDDEN" };
    }
    if (!sent)
      sent = logged(owner, scope, name, () =>
        enqueue(t, s, { design_version_id: version }, trace, uuid),
      );
    return { ...(await sent) };
  };
  const job = child
    ? await (options.executor ?? renderExecutor)(call)
    : await call("generate_try_on");
  const issued = await sent;
  check(
    issued &&
      job?.job_id === issued.job_id &&
      job.design_version_id === version &&
      job.status === issued.status,
    409,
    "TASK_MISMATCH",
  );
  if (child)
    await t.sql`UPDATE agent_tasks SET job_id=${job.job_id},result=${{ job_id: job.job_id, design_version_id: version }} WHERE id=${owner}`;
  return { ...result, job_id: job.job_id, status: job.status };
}
export function registerAgent(api, db, { hash, uuid }, options) {
  const enabled = () => options.agent ?? process.env.NAIL_AGENT !== "0";
  const route = (fn) => async (q, r) => {
    if (q.session.role !== "customer") return r.fail(403, "FORBIDDEN");
    try {
      await fn(q, r, q.session.id);
    } catch (e) {
      if (e instanceof DesignError) return r.fail(e.status, e.message);
      if (e.problem) return r.fail(e.status, e.problem);
      throw e;
    }
  };
  api.get(
    "/tasks/config",
    route(async (q, r) => r.sendData({ enabled: enabled() })),
  );
  api.get(
    "/tasks/:id",
    route(async (q, r, s) => {
      const row =
        uuid.test(q.params.id) &&
        (await one(
          db.sql`SELECT a.id AS task_id,a.trace_id AS task_trace_id,a.intent,a.status,a.result,j.reason FROM agent_tasks a LEFT JOIN jobs j ON a.job_id=j.id WHERE a.id=${q.params.id} AND a.session_id=${s} AND a.store_id=${demo} AND a.parent_task_id IS NULL`,
        ));
      check(row, 404, "NOT_FOUND");
      const { result, ...fields } = row;
      r.sendData({ ...result, ...fields });
    }),
  );
  api.post(
    "/tasks",
    route(async (q, r, s) => {
      check(enabled(), 503, "AGENT_DISABLED");
      const b = q.body,
        key = q.get("idempotency-key");
      check(
        key &&
          key.length <= 128 &&
          b &&
          typeof b === "object" &&
          !Array.isArray(b),
      );
      check(
        !b.design_version_id ||
          (typeof b.design_version_id === "string" &&
            uuid.test(b.design_version_id)),
      );
      const trace = r.get("X-Trace-Id");
      const data = await db.transaction(async (t) => {
        const actor = await one(
          t.sql`SELECT role FROM sessions WHERE id=${s} AND store_id=${demo} AND expires_at>now() FOR UPDATE`,
        );
        check(actor?.role === "customer", 403, "FORBIDDEN");
        const digest = hash(
          JSON.stringify(b, (_, x) =>
            x && typeof x === "object" && !Array.isArray(x)
              ? Object.fromEntries(
                  Object.entries(x).sort(([a], [b]) => a.localeCompare(b)),
                )
              : x,
          ),
        );
        const old = await one(
          t.sql`SELECT payload,result FROM requests WHERE session_id=${s} AND key_hash=${hash(key)}`,
        );
        if (old) {
          check(old.payload.task_digest === digest, 409, "KEY_REUSED");
          return old.result;
        }
        let attempts = 1;
        if (b.clarification_id) {
          const prior =
            typeof b.clarification_id === "string" &&
            uuid.test(b.clarification_id) &&
            (await one(
              t.sql`SELECT attempts,status FROM agent_tasks WHERE id=${b.clarification_id} AND session_id=${s} AND parent_task_id IS NULL AND status='needs_input' AND NOT (result ? 'continued') FOR UPDATE`,
            ));
          check(prior && prior.attempts < 2, 409, "MANUAL_ONLY");
          await t.sql`UPDATE agent_tasks SET result=result||'{"continued":true}'::jsonb WHERE id=${b.clarification_id}`;
          attempts++;
        }
        const start = performance.now();
        const plan = parse(b),
          task = randomUUID();
        await t.sql`INSERT INTO agent_tasks(id,store_id,session_id,trace_id,intent,attempts,status,result) VALUES(${task},${demo},${s},${trace},${plan.intent},${attempts},'running','{}')`;
        await event(
          t,
          task,
          "parse_intent",
          { attempts },
          performance.now() - start,
          plan.intent,
        );
        const output = await workflow(
          t,
          s,
          b,
          plan,
          task,
          trace,
          uuid,
          options,
        );
        if (attempts === 2 && output.status === "needs_input") {
          output.manual = true;
          output.message = "请使用手动控件继续。";
        }
        const result = {
          schema_version: 1,
          task_id: task,
          task_trace_id: trace,
          intent: plan.intent,
          ...output,
        };
        await t.sql`UPDATE agent_tasks SET status=${output.status},version_id=${output.design_version_id ?? null},job_id=${output.job_id ?? null},result=${result} WHERE id=${task}`;
        await t.sql`INSERT INTO requests VALUES(${s},${hash(key)},${{ task_digest: digest }},${result})`;
        return result;
      });
      r.status(data.job_id ? 202 : 200).sendData(data);
    }),
  );
}
