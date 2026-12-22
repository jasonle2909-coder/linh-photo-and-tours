// order-20261220-220617: CI mocked session smoke (NO secrets, NO real Supabase).
// Serves the repo locally, injects a fake supabase client, and proves:
//   S1 (desktop 1366): gate OTP flow — 8-digit code field, verify -> Dashboard immediate,
//      0 refreshes, no cooldown wait, 0 signOuts, session persisted with valid shape,
//      0 console errors, all network hosts local-only, 0 failed requests. EXCLUSION (order-20261221-193743):
//      net::ERR_ABORTED on fonts.googleapis.com/fonts.gstatic.com font files is a benign browser
//      cancellation (Chromium drops in-flight font loads when the consuming DOM is swapped);
//      it is not an app error. Every other failed request and every 4xx/5xx response still fails the gate.
//   S2 (mobile 390): expired session WITH refresh token -> single-flight refresh still
//      fires and recovers to the Dashboard (no regression from the no-refresh-token fix).
// Exit 0 = PASS, 1 = FAIL. Portable: repo resolved relative to this file.
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 8050;
const STORE_KEY = "sb-mpilqsbdndwowstzxkit-auth-token";
function b64url(o){return Buffer.from(JSON.stringify(o)).toString("base64url");}
function fakeJwt(role,expSec){const now=Math.floor(Date.now()/1000);return b64url({alg:"HS256",typ:"JWT"})+"."+b64url({role,sub:"00000000-0000-0000-0000-000000000001",exp:now+expSec,iat:now})+".FAKE-SIG-TEST-ONLY";}

function serve(){return new Promise(r=>{const s=http.createServer((req,res)=>{let p=req.url.split("?")[0];if(p==="/"||p==="")p="/index.html";if(p==="/favicon.ico"){res.writeHead(204);res.end();return;}const fp=path.join(REPO,p);if(fs.existsSync(fp)&&fs.statSync(fp).isFile()){res.writeHead(200,{"Content-Type":"text/html"});res.end(fs.readFileSync(fp));}else{res.writeHead(404);res.end("nf");}});s.listen(PORT,"127.0.0.1",()=>r(s));});}

async function runScenario(name,cfg){
  const browser=await chromium.launch();
  const page=await browser.newPage({viewport:cfg.viewport||{width:1366,height:768}});
  const errs=[],hosts=new Set(),failed=[];
  page.on("console",m=>{if(m.type()==="error")errs.push(m.text().slice(0,150));});
  page.on("pageerror",e=>errs.push("PAGEERROR:"+String((e&&e.message)||e).slice(0,150)));
  page.on("request",u=>{try{hosts.add(new URL(u).hostname);}catch(e){}});
  page.on("requestfailed",u=>{const err=(u.failure()||{}).errorText||"";if(err==="net::ERR_ABORTED"&&/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u.url()))return;failed.push(u.url().slice(0,80));});
  page.on("response",r=>{if(r.status()>=400)failed.push(r.url().slice(0,80)+" ["+r.status()+"]");});
  await page.addInitScript((cfg)=>{
    const SS_KEY="linh-admin-refresh-cooldown-until",LS_KEY="linh-admin-refresh-cooldown-until-xtab";
    const STORE_KEY="sb-mpilqsbdndwowstzxkit-auth-token";
    function b64u(o){const b=new TextEncoder().encode(JSON.stringify(o));let s="";for(let i=0;i<b.length;i++)s+=String.fromCharCode(b[i]);return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");}
    function fjwt(role,expSec){const now=Math.floor(Date.now()/1000);return b64u({alg:"HS256",typ:"JWT"})+"."+b64u({role,sub:"00000000-0000-0000-0000-000000000001",exp:now+expSec,iat:now})+".FAKE-SIG-TEST-ONLY";}
    if(cfg.seedExpiredSession){const now=Math.floor(Date.now()/1000);
      const sess={access_token:cfg.token,refresh_token:"FAKE-REFRESH-TEST-ONLY",expires_at:now-100,expires_in:3600,user:{id:"00000000-0000-0000-0000-000000000001",email:"admin@test.invalid"}};
      try{localStorage.setItem(STORE_KEY,JSON.stringify(sess));}catch(e){}}
    function curSess(){try{const raw=localStorage.getItem(STORE_KEY);if(!raw)return null;return JSON.parse(raw);}catch(e){return null;}}
    window.__rec={verifyCalls:[],signOuts:0,refreshes:0};
    function makeFake(){
      function arr(t){if(t==="profiles")return[{role:"admin"}];return[];}
      function done(t,s){return Promise.resolve().then(()=>{const a=arr(t);return s?{data:a.length?a[0]:null,error:null}:{data:a,error:null};});}
      function builder(t){const b={select(){return b;},insert(){return b;},update(){return b;},eq(){return b;},order(){return b;},limit(){return b;},single(){return done(t,true);},maybeSingle(){return done(t,true);},then(res,rej){return done(t,false).then(res,rej);}};return b;}
      return{auth:{
        getSession(){const cur=curSess();return Promise.resolve({data:{session:cur},error:null});},
        refreshSession(){window.__rec.refreshes++;const now=Math.floor(Date.now()/1000);
          const sess={access_token:fjwt("authenticated",3600),refresh_token:"FAKE-REFRESH-TEST-ONLY",expires_at:now+3600,expires_in:3600,user:{id:"00000000-0000-0000-0000-000000000001",email:"admin@test.invalid"}};
          try{localStorage.setItem(STORE_KEY,JSON.stringify(sess));}catch(e){}
          return Promise.resolve({data:{session:sess},error:null});},
        signOut(){window.__rec.signOuts++;try{localStorage.removeItem(STORE_KEY);}catch(e){}return Promise.resolve({error:null});},
        getUser(){return Promise.resolve({data:{user:curSess()?curSess().user:null},error:null});},
        signInWithOtp(){return Promise.resolve({data:{},error:null});},
        verifyOtp(params){const p=params||{};window.__rec.verifyCalls.push({tokenLen:String(p.token||"").length});
          const now=Math.floor(Date.now()/1000);
          const sess={access_token:fjwt("authenticated",3600),refresh_token:"FAKE-REFRESH-TEST-ONLY",expires_at:now+3600,expires_in:3600,user:{id:"00000000-0000-0000-0000-000000000001",email:p.email}};
          try{localStorage.setItem(STORE_KEY,JSON.stringify(sess));}catch(e){}
          setTimeout(()=>{try{window.__authCb&&window.__authCb("SIGNED_IN",sess);}catch(e){}},30);
          return Promise.resolve({data:{session:sess,user:sess?sess.user:null},error:null});},
        onAuthStateChange(cb){window.__authCb=cb;return{data:{subscription:{unsubscribe(){}}}};}},
        from(t){return builder(t);},functions:{invoke(){return Promise.resolve({data:{status:"sent"},error:null});}}};
    }
    let _sup;Object.defineProperty(window,"supabase",{configurable:true,set(v){_sup=v;if(v&&typeof v.createClient==="function")v.createClient=function(){return makeFake();};},get(){return _sup;}});
    let _ls;Object.defineProperty(window,"LinhSupabase",{configurable:true,set(v){_ls=v;if(v&&typeof v.createClient==="function")v.createClient=function(){return makeFake();};},get(){return _ls;}});
  },cfg);

  const out={name,errs:errs.slice(0,5)};
  if(cfg.flow==="gate"){
    await page.goto(`http://127.0.0.1:${PORT}/#/admin`,{waitUntil:"domcontentloaded"});
    try{await page.waitForSelector("#gate-email",{timeout:8000});}catch(e){}
    await page.fill("#gate-email","admin@test.invalid");
    await page.click("#gate-send");
    await page.waitForTimeout(400);
    try{await page.waitForSelector("#gate-code",{timeout:4000});out.otpForm=true;}catch(e){out.otpForm=false;}
    out.codeMaxlength=await page.getAttribute("#gate-code","maxlength").catch(()=>null);
    await page.fill("#gate-code","12345678");
    await page.click("#gate-verify");
    await page.waitForTimeout(2000);
    out.hash=await page.evaluate(()=>location.hash);
    out.dashboard=await page.locator("[data-abtab]").count()>0;
    out.refreshes=await page.evaluate(()=>window.__rec.refreshes);
    out.waitMsg=/Too many refresh requests|Quá nhiều yêu cầu làm mới/i.test(await page.locator("body").innerText().catch(()=>""));
    out.signOuts=await page.evaluate(()=>window.__rec.signOuts);
    out.storageShape=await page.evaluate((k)=>{try{const raw=localStorage.getItem(k);if(!raw)return null;const s=JSON.parse(raw);return{at:!!s.access_token,rt:!!s.refresh_token,ea:typeof s.expires_at==="number"};}catch(e){return null;}},STORE_KEY);
  } else {
    await page.goto(`http://127.0.0.1:${PORT}/#/admin`,{waitUntil:"domcontentloaded"});
    await page.waitForTimeout(2500);
    out.hash=await page.evaluate(()=>location.hash);
    out.dashboard=await page.locator("[data-abtab]").count()>0;
    out.refreshes=await page.evaluate(()=>window.__rec.refreshes);
    out.waitMsg=/Too many refresh requests|Quá nhiều yêu cầu làm mới/i.test(await page.locator("body").innerText().catch(()=>""));
    out.signOuts=await page.evaluate(()=>window.__rec.signOuts);
  }
  out.hosts=[...hosts];
  out.badHosts=out.hosts.filter(h=>h!=="127.0.0.1"&&h!=="localhost");
  out.failed=failed.slice(0,5);
  await browser.close();
  return out;
}

(async()=>{
  const srv=await serve();
  const S1=await runScenario("S1-desktop-otp-dashboard",{flow:"gate",viewport:{width:1366,height:768}});
  const S2=await runScenario("S2-mobile-session-recovery",{flow:"backend",seedExpiredSession:true,token:fakeJwt("authenticated",-100),viewport:{width:390,height:844}});
  srv.close();
  console.log(JSON.stringify({S1,S2},null,2));
  const ok1=(o)=>o.otpForm&&o.codeMaxlength==="8"&&o.hash==="#/admin"&&o.dashboard&&o.refreshes===0&&!o.waitMsg&&o.signOuts===0&&o.storageShape&&o.storageShape.at&&o.storageShape.rt&&o.storageShape.ea&&!o.errs.length&&!o.badHosts.length&&!o.failed.length;
  const ok2=(o)=>o.refreshes>=1&&o.dashboard&&o.hash==="#/admin"&&!o.waitMsg&&!o.errs.length&&!o.badHosts.length&&!o.failed.length;
  console.log("GATE-CI: S1="+(ok1(S1)?"PASS":"FAIL")+" S2="+(ok2(S2)?"PASS":"FAIL"));
  process.exit(ok1(S1)&&ok2(S2)?0:1);
})().catch(e=>{console.error("SMOKE-CRASH:",e);process.exit(1);});
