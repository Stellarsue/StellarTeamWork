const {chromium}=require("playwright")
const assert=require("node:assert/strict")
;(async()=>{
 const browser=await chromium.launch({channel:"chrome",headless:true})
 try {
 const ctx=await browser.newContext({locale:"zh-CN",viewport:{width:1360,height:850}})
 const page=await ctx.newPage()
 page.on("pageerror",e=>console.log("client error",e.name,e.message.slice(0,135)))
 page.on("response",r=>{if(r.status()>=400&&r.status()!=401)console.log("HTTP error",new URL(r.url()).pathname.split('/').at(-1),r.status())})
 const base="http://localhost:3000"
 await page.goto(base+'/zh/pricing',{waitUntil:'domcontentloaded'})
 assert.equal(page.url(),base+'/login')
 console.log("pricing redirected to login")
 await page.getByRole("button",{name:"进入工作台"}).click()
 await page.waitForURL(url=>url.pathname!=="/login",{timeout:30000})
 console.log("authenticated",(await ctx.request.get(base+"/api/me")).status())
 if (page.url().endsWith('/onboarding')) {
  const existing=page.locator('button[role=radio]:not([aria-expanded])')
  await existing.waitFor({timeout:18000})
  console.log('existing workspace count',await existing.count())
  assert.equal(await existing.count(),1)
  await existing.click()
  await page.getByRole('button',{name:/^(打开 |Open )/}).click({timeout:9000})
 }
 await page.waitForURL(/\/issues(\?|$)/,{timeout:25000})
 await page.waitForTimeout(2600)
 for (const suffix of ['issues','projects','agents','runtimes','settings']) {
  const slug=new URL(page.url()).pathname.split('/')[1]
  if(suffix!=='issues')await page.goto(base+'/'+slug+'/'+suffix,{waitUntil:'domcontentloaded'})
  await page.waitForTimeout(2000)
  const content=await page.locator("body").innerText()
  console.log(suffix,"content length",content.length,"promo links",await page.locator('a[href*="/pricing"],a[href*="contact-sales"],a[href*="discord.gg"],a[href*="/download"],a[href*="changelog"]').count())
  assert.ok(content.trim().length>5)
  assert.doesNotMatch(content,/在 GitHub 上 Star|下载桌面端|免费试用|加入候补|联系销售|Application error|Something went wrong/i)
 }
 await page.goto(base+'/',{waitUntil:'domcontentloaded'})
 await page.waitForURL(/\/issues(\?|$)/,{timeout:15000})
 console.log("root resolved to issues")
 }finally{await browser.close()}
})().catch(e=>{console.log(e.message.slice(0,320));process.exitCode=1})
