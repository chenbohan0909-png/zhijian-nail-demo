import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const browser = await chromium.launch({channel:"chrome"});
try {
  const page=await browser.newPage({viewport:{width:1366,height:900}});
  page.setDefaultTimeout(90000);
  const errors=[];
  page.on("pageerror", e=>errors.push(e.message));
  await page.route("**/api/v1/try-ons",r=>{
    if(r.request().method()==="POST" && r.request().postDataJSON().scenario==="live"){
      errors.push("Unexpected live request");
      return r.abort();
    }
    return r.continue();
  });
  const act=a=>page.locator('[data-a="'+a+'"]:visible').last();
  const click=async a=>{await act(a).click();await page.waitForFunction(()=>!document.body.dataset.busy)};
  const ready=async()=>page.waitForSelector('[data-a="save"]:enabled');
  const url="http://127.0.0.1:4329/";
  await page.goto(url+"?studio");await ready();
  for(let k=0;k<12;k++) {
    const finger=(k+2)%5;
    await click("finger:"+finger);
    if(await act("color:"+k).isDisabled()){
      await click("finger:"+((finger+1)%5));
    }
    if(await act("color:"+k).isDisabled()) await click("finger:"+((finger+2)%5));
    await act("color:"+k).hover();
    assert.match(await page.innerText(".wb-tip"),/预览中/);
    await click("color:"+k);await ready();
    assert.equal(await act("color:"+k).getAttribute("aria-pressed"),"true");
    assert.equal(await page.locator("[stroke-dasharray]").count(),0);
  }
  console.log("PASS 5 fingers and 12 colors, hover and apply, no dotted outline");
  for(const shape of ["杏仁","方圆","椭圆","圆形","方形","原甲"]){
    await page.fill("#wish","改成"+shape);
    await page.press("#wish","Enter");
    await page.waitForFunction(()=>!document.body.dataset.busy);
    await ready();
    const actual=await page.innerText(".wb-caption");
    console.log("Shape",shape,actual);
    assert.ok(actual.includes(shape));
  }
  console.log("PASS 6 shapes, inline keyboard");
  await click("try");await click("upload");
  const file=await readFile("../nail-ui/public/hand.jpg");
  const dt=await page.evaluateHandle(data=>{
    const dt=new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(data),x=>x.charCodeAt(0))],"photo.jpg",{type:"image/jpeg"}));
    return dt;
  },file.toString("base64"));
  await page.dispatchEvent("#drop","drop",{dataTransfer:dt});
  await page.getByText("已自动识别 5 枚指甲").waitFor();
  console.log(await page.innerText(".trial"));
  await click("library");
  await page.locator("dialog button").filter({hasText:"示范手"}).click();
  await page.getByText("已选示范手").waitFor();
  await click("library");
  await page.locator("dialog button").filter({hasText:"实时试戴"}).click();
  await page.getByText("已自动识别 5 枚指甲").waitFor();
  await click("delete");await click("remove");
  assert.deepEqual(errors,[]);
  console.log("PASS drag, scan, library, restore, deletion without live generation");
} finally {await browser.close()}
