import * as path from 'node:path';
// 배치 켬/끔 A/B(실제 모델). 띄우기: set -a; . ~/.config/sinclair/env; set +a; node --experimental-transform-types 이파일
const R = path.resolve(import.meta.dirname, '../../..');
const { createWebEngine } = await import(R+'/packages/engine-web/src/index.ts');
const { agentFromEnv, runAct } = await import(R+'/packages/agent/src/index.ts');
const { serveShop } = await import(R+'/samples/web-shop/scripts/serve.ts');
const http = await import('node:http');
const shop = await serveShop();
const FORM = `<!doctype html><meta charset=utf-8><title>가입</title><h1>회원 가입</h1><form onsubmit="event.preventDefault();document.body.innerHTML='<h1>가입 완료</h1><p>'+[n.value,e.value,c.value,m.value].join('/')+'</p>'"><label>이름 <input id=n></label><br><label>이메일 <input id=e></label><br><label>도시 <input id=c></label><br><label>메모 <input id=m></label><br><button>가입하기</button></form>`;
const fs = http.createServer((_q,s)=>{s.writeHead(200,{'content-type':'text/html; charset=utf-8'});s.end(FORM);}); await new Promise<void>(r=>fs.listen(0,'127.0.0.1',()=>r()));
const formUrl = `http://127.0.0.1:${(fs.address() as any).port}/`;
const tasks = [
 { k:'form', url: formUrl, goal:'이름 홍길동, 이메일 qa@example.test, 도시 서울, 메모 테스트 로 가입한다', want:'홍길동/qa@example.test/서울/테스트' },
 { k:'coupon', url: shop.url+'/fixed/', goal:'사과를 한 번 담고 장바구니를 열어 쿠폰 WELCOME10 을 적용한다', want:'1,080' },
];
const jobs:any[]=[]; for (let i=0;i<3;i++) for (const t of tasks) for (const b of ['0','1']) jobs.push({t,b,i});
const rows:any[]=[];
const work = async()=>{ for(;;){ const j=jobs.shift(); if(!j) return; const en = await createWebEngine({ startUrl:j.t.url, env:process.env });
 try { await en.session.restart?.(); const a=agentFromEnv({...process.env,SINCLAIR_AGENT_MODEL_BATCH:j.b}); const t0=Date.now(); const r=await runAct(en,j.t.goal,{executor:a.executor}); const ms=Date.now()-t0; const o=await en.observe(); 
  rows.push({task:j.t.k,batch:j.b,ok:r.ok,right:JSON.stringify(o.root).includes(j.t.want),calls:r.modelCalls,turns:r.turns,ms,inTok:r.usage?.inputTokens,outTok:r.usage?.outputTokens,reason:r.reason}); }
 catch(e:any){ rows.push({task:j.t.k,batch:j.b,err:String(e.message).slice(0,200)}); } finally { await en.close?.().catch(()=>{}); await en.dispose?.(); } } };
await Promise.all([work(),work(),work(),work()]);
rows.sort((a,b)=>(a.task+a.batch).localeCompare(b.task+b.batch)); for(const r of rows) console.log(JSON.stringify(r));
process.exit(0);
