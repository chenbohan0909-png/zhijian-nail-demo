import {chromium} from "playwright-core";
import assert from "node:assert/strict";
const b=await chromium.launch({channel:"chrome"});
try{
const ctx=await b.newContext({viewport:{width:1366,height:900}});
const c=await ctx.newPage(),m=await ctx.newPage();
let live=false;
c.on("response",async r=>{if(r.url().endsWith("/capabilities"))live=(await r.json()).live});
await ctx.route("**/api/v1/try-ons",r=>r.abort());
const url="http://127.0.0.1:4329/";
await c.goto(url+"?star");
await c.locator(".star-proof img").last().evaluate(el=>el.decode());
await c.click('[data-a="close"]');
await m.goto(url+"?merchant");
await m.getByText("顾客询价",{exact:true}).waitFor();
await m.screenshot({path:"../nail-ui/preview/09-inbox.png"});
assert.equal(await c.locator("article").count(),12);
await c.fill("#wish","试试星夜薄巧，改杏仁甲，无名指换粉色");
await c.press("#wish","Enter");
await c.getByText("已选甲型 · 杏仁").waitFor();
assert.match(await c.innerText("body"),/无名指 · S07/);
assert.equal(live,true);
assert.equal(await c.locator("dialog[open]").count(),0);
await m.reload();
await m.getByText("顾客询价",{exact:true}).waitFor();
await c.click('[data-a="home"]:visible >> nth=0');
await c.waitForSelector("article");
console.log("PASS 4329 customer/merchant tabs, reload, 12 works, combined prompt, star proof, live enabled");
}finally{await b.close()}
