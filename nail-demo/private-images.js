import { randomUUID } from "node:crypto";
import { writeFile, rm } from "node:fs/promises";
import { one } from "./db.js";
export async function storeImage(
  t,
  folder,
  session,
  bytes,
  kind,
  files,
  source = null,
) {
  const key = randomUUID(),
    path = folder + "/" + key;
  await writeFile(path, bytes, { mode: 0o600, flag: "wx" });
  files.push(path);
  return one(t.sql`INSERT INTO assets(session_id,object_key,kind,source_id,expires_at)
 VALUES(${session},${key},${kind},${source},coalesce((SELECT expires_at FROM assets WHERE id=${source}),now()+interval '1 hour'))
 RETURNING id,expires_at`);
}
export async function atomicFiles(db, fn) {
  const files = [];
  try {
    return await db.transaction((t) => fn(t, files));
  } catch (e) {
    await Promise.allSettled(files.map((path) => rm(path, { force: true })));
    throw e;
  }
}
