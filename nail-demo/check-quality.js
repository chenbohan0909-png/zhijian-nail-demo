import { source, root, digest } from "./real/inputs.js";
import { atlas, raw } from "./real/transfer.js";
import { finish, refined } from "./real/finish.js";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { opticalGeometry, optical } from "./real/optical.js";
const v8 = process.argv[2] !== "v5";
const g = await (v8 ? opticalGeometry : refined)(),
  refs = await atlas(source(4), g.ref);
for (let i = 0; i < 4; i++) {
  const h = g["H0" + (i + 1)],
    original = await raw(source(i));
  let shared;
  const expectedSide = i === 1 ? "R" : "L";
  assert.deepEqual(Object.keys(h.nails), ["1", "2", "3", "4", "5"]);
  for (const k of "YCM") {
    const id = k + "0" + (i + 1),
      path = root + (v8 ? "v8/" : "v5/") + id;
    const meta = JSON.parse(await readFile(path + ".json"));
    assert.equal(meta.id, id);
    for (const finger of Object.keys(h.nails)) {
      const reference =
        k === "Y"
          ? "R2"
          : k === "C" || finger === "1"
            ? "L2"
            : expectedSide + finger;
      assert.equal(meta.keys[finger], reference);
    }
    const [mask, result] = await (v8 ? optical : finish)(
      source(i),
      h,
      refs,
      (n) => meta.keys[n],
    );
    assert.equal(digest(result), meta.sha256);
    assert.ok(result.equals(await readFile(path + ".png")));
    if (!v8 && k !== "M")
      assert.ok(result.equals(await readFile(root + "v4/" + id + ".png")));
    assert.equal(digest(mask), meta.mask);
    assert.equal(digest(mask), (shared ??= meta.mask));
    const pixels = await raw(result),
      m = await raw(mask);
    assert.equal(pixels.length, original.length);
    let changed = 0;
    for (let j = 0; j < original.length; j++)
      if (original[j] !== pixels[j]) {
        assert.ok(m[j]);
        changed++;
      }
    assert.ok(changed > 0);
    console.log("PASS", id, meta.seconds, changed);
  }
}
