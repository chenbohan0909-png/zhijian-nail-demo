import { palette, styles } from "./references.js";
import { PGlite } from "@electric-sql/pglite";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import lock from "proper-lockfile";
import { fileURLToPath } from "node:url";

export const demo = "d3407405-4291-4655-a906-f7890f081fef";
export const one = async (q) => (await q).rows[0];
export async function open(root = ".local") {
  if (process.env.NODE_ENV === "production") throw Error("Demo disabled");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const release = await lock.lock(root);
  const db = new PGlite(root + "/pg");
  const folder = root + "/private/" + demo;
  async function init(reset = false, references = false) {
    await db.transaction(async (t) => {
      await t.exec(
        "CREATE TABLE IF NOT EXISTS migrations(version int primary key)",
      );
      for (const version of [1, 2, 3, 4, 5, 6, 7, 8]) {
        if (
          await one(
            t.sql`select version from migrations where version=${version}`,
          )
        )
          continue;
        const path = new URL(
          String(version).padStart(3, "0") + ".sql",
          import.meta.url,
        );
        await t.exec(await readFile(path, "utf8"));
        await t.sql`insert into migrations values(${version})`;
      }
      if (reset) await t.sql`delete from stores where demo and id=${demo}`;
      await t.sql`insert into stores values(${demo},'指间造物',true) on conflict do nothing`;
      if (!(await one(t.sql`select id from stores where demo and id=${demo}`)))
        throw Error("Wrong store");
      if (references) {
        for (const [code, material, hex] of palette)
          await t.sql`insert into colors values(${demo},${code},${material},${hex}) on conflict do nothing`;
        for (const [pos, style] of styles.entries()) {
          const w = await one(
            t.sql`insert into works(store_id,position,name,template_json) values(${demo},${pos + 1},${style.name},${style.fingers}) on conflict do nothing returning id`,
          );
          if (!w) {
            // Preserve old design snapshots while correcting the ring-finger base in new versions.
            if (style.name === "星夜薄巧")
              await t.sql`UPDATE works SET template_json=${style.fingers} WHERE store_id=${demo} AND name=${style.name} AND template_json->>'L4'='S03'`;
            continue;
          }
          const deltas = Object.fromEntries(
            palette.map(([code]) => [code, code === "S07" ? 1000 : 0]),
          );
          const plan = {
            cents: 2000,
            included: pos === 1,
            colors_included: pos === 1,
          };
          await t.sql`insert into price_rules(work_id,revision,base_cents,duration_min,delta_json,removal_json) values(${w.id},1,${style.price},${style.min},${deltas},${plan})`;
        }
        return;
      }
      for (const [code, material, hex] of [
        ["S01", "奶油胶", "#edc466"],
        ["S02", "透棕胶", "#995e46"],
        ["S07", "玫瑰猫眼胶", "#ce8594"],
      ]) {
        await t.sql`insert into colors values(${demo},${code},${material},${hex}) on conflict do nothing`;
      }
      for (const [i, name, color, price, min] of [
        [1, "柠檬奶霜", "S01", 12800, 60],
        [2, "榛果拿铁", "S02", 14800, 70],
        [3, "玫瑰丝绒", "S07", 16800, 80],
      ]) {
        const template = Object.fromEntries(
          [...Array(10)].map((_, j) => [
            (j < 5 ? "L" : "R") + ((j % 5) + 1),
            color,
          ]),
        );
        const w = await one(
          t.sql`insert into works(store_id,position,name,template_json) values(${demo},${i},${name},${template}) on conflict do nothing returning id`,
        );
        if (w)
          await t.sql`insert into price_rules(work_id,revision,base_cents,duration_min,delta_json,removal_json) values(${w.id},1,${price},${min},${{ S01: 0, S02: 0, S07: i === 3 ? 0 : 1000 }},${{ cents: 2000, included: i === 2, colors_included: i === 2 }})`;
      }
    });
    if (reset) await rm(folder, { recursive: true, force: true });
    await mkdir(folder, { recursive: true, mode: 0o700 });
  }
  async function put(session, bytes) {
    const key = randomUUID();
    await writeFile(folder + "/" + key, bytes, { flag: "wx", mode: 0o600 });
    return one(
      db.sql`insert into assets(session_id,object_key) select id,${key} from sessions where id=${session} and store_id=${demo} and role='customer' returning id`,
    );
  }
  async function worker() {
    return one(
      db.sql`update jobs set status='succeeded' where id=(select id from jobs where store_id=${demo} and kind='probe' and status='queued' order by created_at limit 1 for update skip locked) returning id,status,trace_id`,
    );
  }
  return {
    db,
    init,
    put,
    worker,
    folder,
    close: async () => {
      await db.close();
      await release();
    },
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = await open();
  try {
    await app.init(process.argv[2] === "reset");
    if (process.argv[2] === "worker") {
      await app.db.sql`insert into jobs(store_id,kind) values(${demo},'probe')`;
      console.log(await app.worker());
    } else console.log("Demo ready");
  } finally {
    await app.close();
  }
}
