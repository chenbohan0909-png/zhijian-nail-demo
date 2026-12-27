import { one } from "./db.js";
export async function estimate(t, v, state) {
  const rule =
    await one(t.sql`SELECT revision,base_cents,delta_json,removal_json FROM price_rules
    WHERE work_id=${v.work_id} AND revision=${v.template_snapshot.rule_revision}`);
  const { removal_json: plan } = rule;
  const lines = [{ code: "base", cents: rule.base_cents }];
  for (const f of v.fingers) {
    if (v.template_snapshot.original[f.finger] === f.color_id) continue;
    lines.push({
      code: "color",
      finger: f.finger,
      color_id: f.color_id,
      included: plan.colors_included,
      cents: plan.colors_included ? 0 : rule.delta_json[f.color_id],
    });
  }
  if (state === "required")
    lines.push({
      code: "removal",
      included: plan.included,
      cents: plan.included ? 0 : plan.cents,
    });
  if (lines.some((l) => !Number.isSafeInteger(l.cents) || l.cents < 0))
    throw Error("Invalid price rule");
  const known = lines.reduce((n, l) => n + l.cents, 0);
  const pending = state === "unknown" ? ["removal"] : [];
  if (v.template_snapshot.charms?.length) pending.push("charms");
  return one(t.sql`INSERT INTO estimates(version_id,rule_revision,rule_snapshot,removal_state,lines,pending,known_cents,total_cents)
    VALUES(${v.design_version_id},${rule.revision},${rule},${state},${lines},${pending},${known},${pending.length ? null : known})
    RETURNING id AS estimate_id,version_id AS design_version_id,rule_revision,removal_state,lines,pending,known_cents,total_cents,created_at`);
}
