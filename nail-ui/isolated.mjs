// Local presentation instance for the newer backend code. Never opens nail-demo/.local.
import { start } from "../nail-demo/server.js";
import { frontend } from "./server.mjs";
import { fileURLToPath } from "node:url";
const folder = fileURLToPath(
  new URL(".reference-presentation", import.meta.url),
);
const backend = await start(folder, 0, () => {}, { references: true });
const ui = frontend(backend.origin, "studio_references");
ui.once("error", async (error) => {
  console.error(error.message);
  await backend.stop();
  process.exitCode = 1;
});
ui.listen(4329, "127.0.0.1", () => console.log("http://127.0.0.1:4329"));
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await new Promise((r) => ui.close(r));
  await backend.stop();
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
