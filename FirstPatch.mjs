import {createServer} from 'node:http'

function repoOf(url) {
 const m=/^(?:git\+)?(?:https?:\/\/|git:\/\/|ssh:\/\/git@|git@)github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?(?:#.*)?$/i.exec(url||'')
 if(!m || m.slice(1).some(x=>/^\.+$/.test(x))) throw Error('No supported public GitHub repository in package metadata.')
 return m.slice(1).join('/')
}
function skill(text){
 const patterns={doc:/\b(?:documentation|docs?|readme|typos?|tutorials?)\b/i,test:/\b(?:tests?|testing|specs?|coverage|jest|vitest|playwright)\b/i,accessibility:/\b(?:a11y|accessibility|aria|screen reader|keyboard navigation)\b/i,typescript:/\b(?:typescript|ts|typings?|type definitions?)\b/i}
 return Object.keys(patterns).filter(key=>patterns[key].test(text))
}
function nextStep(key){
 return ({doc:'Find the affected passage and check the example against the current version.',test:'Run the nearest test suite and add one case that reproduces the gap.',accessibility:'Reproduce with keyboard navigation and document the expected focus order or accessible name.',typescript:'Create a minimal typed example and run the project type checker.'})[key]||'Reproduce the issue and record expected versus actual behavior.'
}
function rank(items,focus,now=Date.now(),first=false){
 if(!Array.isArray(items)) throw Error('Unexpected issue response')
 return items.filter(i=>i.state==='open' && !i.pull_request && !i.locked && !i.assignee && i.assignees?.length===0 && Number.isInteger(i.number))
 .map(i=>{
  const tags=(i.labels||[]).map(l=>String(l.name||l).toLowerCase())
  const beginner=tags.some(t=>/\b(?:good[ _-]+first[ _-]+issue|beginner(?: friendly)?|first[ _-]+timers[ _-]+only|easy pick)\b/.test(t))
  const help=tags.includes('help wanted')
  const skills=skill(i.title+' '+tags.join(' '))
  const matches=skills.includes(focus)
  const age=now-Date.parse(i.updated_at), fresh=age>=0&&age<30*86400000
  const reasons=[beginner&&'Beginner label',help&&'Help wanted',matches&&'Skill match',fresh&&'Updated within 30 days'].filter(Boolean)
  return {beginner,step:nextStep(matches?focus:skills[0]),comments:Number.isInteger(i.comments)?i.comments:null,number:i.number,title:i.title,score:8*beginner+4*matches+2*help+1*fresh,reasons}
 }).filter(i=>!first||i.beginner).sort((a,b)=>b.score-a.score).slice(0,5)
}
function routeFor(rows,path){
 return rows?.find(r=>r.method==='GET' && r.path===path && r.routeId)?.routeId
}
function valid(name){return /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]{0,150}$/.test(name)&&name.length<=214}
async function scan(name,focus,get,router,strict=false,first=false){
 if(strict&&!router)throw Error('Strict mode requires PRODUCK_API_KEY. No request made.')
 const trace=[]
 let repo,version=null
 if(valid(name)){
  const pkg=await get('https://registry.npmjs.org/'+encodeURIComponent(name)+'/latest')
  repo=repoOf(pkg.repository?.url||pkg.repository)
  version=pkg.version
  trace.push('npm registry · '+name+'@'+version+' → '+repo)
 }else{
  const source=/^[\w.-]+\/[\w.-]+$/.test(name)?'https://github.com/'+name:name
  repo=repoOf(source)
  trace.push('GitHub input · '+repo)
 }
 const [owner,project]=repo.split('/')
 const base='https://github.com/'+repo
 let connected=false
 if(router){
  try{trace.push(await router.check());connected=true}
  catch(e){if(strict)throw Error('MCP check failed · '+e.message);trace.push('MCP unavailable · '+e.message)}
 }else trace.push('Public mode · no Produck key configured')
 async function read(suffix,query={}){
  const path='/repos/{owner}/{repo}'+suffix
  if(connected){
   try{
    const value=await router.read(path,{owner,repo:project},query)
    if(suffix==='/issues'? !Array.isArray(value): suffix? !value?.files:value?.full_name?.toLowerCase()!==repo.toLowerCase()) throw Error('Unexpected response')
    trace.push('Produck REST · GET '+path)
    return value
   }catch(e){if(strict)throw Error('Produck failed for '+path+' · '+e.message);trace.push('Router fallback · '+e.message)}
  }
  const value=await get('https://api.github.com/repos/'+repo+suffix+'?'+Object.entries(query).map(([k,v])=>k+'='+v).join('&'))
  trace.push('GitHub direct · GET '+path)
  return value
 }
 const meta=await read('')
 if(meta.private===true||meta.visibility==="private"||meta.visibility==="internal")throw Error("Only public repositories are supported.")
 if(meta.archived||meta.disabled)throw Error(repo+' is archived or disabled. Choose another package.')
 const [issues,profile]=await Promise.all([read('/issues',{state:'open',sort:'updated',direction:'desc',per_page:100}),read('/community/profile').catch(e=>{if(strict)throw e;trace.push('Community profile unavailable');return null})])
 const guide=profile?.files?.contributing?.html_url
 return {repo,base,mode:mode(trace),version,trace,guide:typeof guide==='string'&&guide.startsWith('https://github.com/')?guide:null,checked:new Date().toISOString(),items:rank(issues,focus,Date.now(),first),sample:issues.length}
}
function mode(trace){
 const count=trace.filter(t=>t.startsWith('Produck REST ·')).length
 return count===3?'Produck · 3/3 GitHub calls':count?'Mixed · '+count+'/3 GitHub calls via Produck':'Direct GitHub · 0/3 via Produck'
}
async function doctor(router){
 if(!router)throw Error('Missing PRODUCK_API_KEY. Device pairing alone does not configure the app key.')
 const status=await router.check()
 const result=await router.read('/repos/{owner}/{repo}',{owner:'octocat',repo:'Hello-World'},{})
 if(result?.full_name?.toLowerCase()!=='octocat/hello-world')throw Error('Unexpected GitHub repository returned by Produck.')
 return status+' · REST discovery and execution verified for '+result.full_name
}

const root='https://agentic.tryproduck.com'
async function request(url,body,extra={}){
 const headers={Accept:'application/json','User-Agent':'FirstPatch/0.6',...extra}
 if(body){headers.Authorization='Bearer '+process.env.PRODUCK_API_KEY;headers['Content-Type']='application/json'}
 const res=await fetch(url,{headers,body:body?JSON.stringify(body):undefined,method:body?'POST':'GET',signal:AbortSignal.timeout(12000),redirect:'error'})
 if(res.status===429||res.headers.get('x-ratelimit-remaining')==='0'&&!res.ok)throw Error('Provider request limit reached. Try again later.')
 if(!res.ok)throw Error(new URL(url).hostname+' returned '+res.status)
 return res
}
async function get(url){return (await request(url)).json()}
async function post(endpoint,data){return (await request(root+'/api/v1/'+endpoint,data)).json()}
async function rpcReply(res,id,decoder){
 if(!res.headers.get('content-type')?.includes('text/event-stream'))return res.json()
 const reader=res.body.getReader()
 const decode=decoder||new TextDecoder()
 let buffer=''
 try{
  for(;;){
   const {done,value}=await reader.read()
   buffer+=done?decode.decode()+'\n\n':decode.decode(value,{stream:true})
   let boundary
   while((boundary=/\r?\n\r?\n/.exec(buffer))){
    const event=buffer.slice(0,boundary.index)
    buffer=buffer.slice(boundary.index+boundary[0].length)
    const data=event.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5).trimStart()).join('\n')
    if(!data||data==='[DONE]')continue
    const reply=JSON.parse(data)
    if(reply.id===id)return reply
   }
   if(done)throw Error('MCP stream closed without a matching reply')
   if(buffer.length>2097152)throw Error('MCP event too large')
  }
 }finally{await reader.cancel().catch(()=>{})}
}
async function probeTools(rpc,seed=Date.now()%1000000){
 const verified=[]
 for(const [index,name] of ['search','execute'].entries()){
  const n=seed+index
  const expected='fp_'+(n*17+23)+'_ok'
  const code='async () => { return "fp_" + ('+n+' * 17 + 23) + "_ok" }'
  const reply=await rpc('tools/call',{name,arguments:{code}})
  const evidence=[reply?.structuredContent,...(reply?.content||[]).filter(c=>c.type==='text').map(c=>c.text)]
  if(reply?.isError||!JSON.stringify(evidence).includes(expected))throw Error('MCP '+name+' did not return the expected computation')
  verified.push(name)
 }
 return 'MCP calls verified · '+verified.join(' + ')+' · computation only'
}
function makeRouter(){
 let seq=0
 const headers={Accept:'application/json, text/event-stream'}
 async function rpc(method,params,notify=false){
  const id=++seq
  const res=await request(root+'/mcp',{jsonrpc:'2.0',method,params,...(notify?{}:{id})},headers)
  const sid=res.headers.get('mcp-session-id')
  if(sid)headers['Mcp-Session-Id']=sid
  if(notify){await res.body?.cancel();return}
  const obj=await rpcReply(res,id)
  if(obj?.id!==id||!obj.result)throw Error('MCP request failed at '+method)
  return obj.result
 }
 return {
  async check(){
   const init=await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'FirstPatch',version:'0.7.0'}})
   headers['MCP-Protocol-Version']=init.protocolVersion
   await rpc('notifications/initialized',{},true)
   const list=await rpc('tools/list',{})
   if(!['search','execute'].every(name=>list.tools.some(t=>t.name===name)))throw Error('Router tools missing')
   return 'MCP connected · search + execute discovered'
  },
  probe:()=>probeTools(rpc),
  async read(path,path_params,query){
   const matches=await post('search',{provider:'github',query:path})
   const route_id=routeFor(matches.candidates,path)
   if(!route_id)throw Error('No matching GET route for '+path)
   const r=await post('call',{route_id,path_params,...(Object.keys(query).length?{query_params:query}:{})})
   if(r.error||r.status>=400)throw Error('Provider rejected request')
   const value=r.body??r.data??r.result??r
   return typeof value==='string'?JSON.parse(value):value
  }
 }
}

async function test(){
 let count=0
 const ok=x=>{if(!x)throw Error('Failed check '+(count+1));count++}
 ok(valid('@org/pkg')&&!valid('../foo')&&!valid('a?b'))
 ok(repoOf('git+https://github.com/org/test.git')==='org/test')
 ok(repoOf('git@github.com:org/test.git')==='org/test')
 let rejected=false;try{repoOf('https://github.com.invalid/org/test')}catch{rejected=true}ok(rejected)
 const i={number:1,title:'write tests',state:'open',assignees:[],labels:[]}
 for(const bad of [{pull_request:{}},{state:'closed'},{assignees:[{}]},{locked:true},{assignee:{}},{assignees:undefined}])ok(!rank([{...i,...bad}],'any').length)
 const items=[i,{...i,number:2,title:'Docs',labels:[{name:'good first issue'}]}]
 ok(rank(items,'test')[0].number===2)
 ok(rank(items,'test')[1].score===4)
 ok(routeFor([{method:'POST',path:'a',routeId:1},{method:'GET',path:'a',routeId:2}],'a')===2)
 const fake=async url=>url.includes('registry.')?{version:'1',repository:'https://github.com/org/pkg'}:url.includes('/issues')?items:{}
 const a=await scan('pkg','any',fake,null)
 ok(a.items.length===2&&!a.guide)
 const b=await scan('pkg','any',fake,{check:async()=> 'connected',read:async()=>{throw Error('offline')}})
 ok(b.trace.filter(x=>x.includes('fallback')).length===3)
 const c=await scan('pkg','any',fake,{check:async()=> 'connected',read:async p=>p.endsWith('issues')?items:{full_name:'org/pkg',files:{contributing:{html_url:'https://github.com/org/pkg/blob/main/CONTRIBUTING.md'}}}})
 ok(c.guide&&c.trace.filter(x=>x.includes('Produck REST')).length===3)
 ok(a.mode.startsWith('Direct')&&b.mode.startsWith('Direct')&&c.mode.startsWith('Produck'))
 ok(mode(['Produck REST · GET /repos']).startsWith('Mixed'))
 for(const name of ['org/pkg','https://github.com/org/pkg.git']){
 const d=await scan(name,'any',async url=>{if(url.includes('registry.'))throw Error('Wrong provider');return fake(url)},null)
 ok(d.repo==='org/pkg'&&d.version===null)
 }
 for(const router of [null,{check:async()=>'',read:async()=>({full_name:'wrong'})},{check:async()=>{throw Error('offline')}}]){
 let failed=false;try{await doctor(router)}catch{failed=true}ok(failed)
 }
 ok((await doctor({check:async()=>'ok',read:async()=>({full_name:'octocat/Hello-World'})})).includes('verified'))
 ok(rank(items,'any',Date.now(),true).length===1)
 ok(rank([i],'any',Date.now(),true).length===0)
 const good={check:async()=>'ok',read:async path=>path.endsWith('issues')?items:{full_name:'org/pkg',files:{}}}
 let directCalls=0
 const deny=async()=>{directCalls++;throw Error('Unexpected fallback')}
 for(const bad of [null,{check:async()=>{throw Error('disconnected')}},{...good,read:async()=>null},{...good,read:async path=>path.includes('community')?null:good.read(path)},{...good,read:async path=>path.endsWith('issues')?{}:good.read(path)}]){
 let failed=false
 try{await scan('org/pkg','any',deny,bad,true)}catch{failed=true}
 ok(failed)
 }
 const live=await scan('org/pkg','any',deny,good,true,true)
 ok(live.items.length===1&&live.items[0].number===2)
 ok(live.mode.startsWith('Produck')&&directCalls===0)
 ok(Number.isFinite(Date.parse(live.checked)))
 for(const flag of [{private:true},{visibility:'internal'},{visibility:'private'},{archived:true},{disabled:true}]){
 let blocked=false
 try{await scan('org/pkg','any',deny,{...good,read:async()=>({full_name:'org/pkg',...flag})},true)}catch(e){blocked=/public repositories|archived/.test(e.message)}
 ok(blocked)
 }
 const jsonReply=await rpcReply({headers:{get:()=>'application/json'},json:async()=>({id:3})},3)
 ok(jsonReply.id===3)
 async function streamTest(chunks){
  let cancelled=false
  const reader={read:async()=>chunks.length?{value:chunks.shift(),done:false}:{done:true},cancel:async()=>{cancelled=true}}
  try{return await rpcReply({headers:{get:()=>'text/event-stream; charset=utf-8'},body:{getReader:()=>reader}},7,{decode:x=>x||''})}
  finally{ok(cancelled)}
 }
 const chunks=[': ping\r\n\r\ndata: {"id":1}\r\n\r\ndata: {"id":','7,\r\ndata: "result":true}\r\n\r','\n','do not wait']
 ok((await streamTest(chunks)).result===true)
 ok(chunks.length===1)
 ok((await streamTest(['data: {"id":7}\n\n'])).id===7)
 let ended=false
 try{await streamTest(['data: {"id":2}\n\n'])}catch(e){ended=e.message.includes('without a matching')}
 ok(ended)
 const called=[]
 const outcome=await probeTools(async(method,p)=>{
  ok(method==='tools/call')
  called.push(p.name)
  const value=called.length===1?'fp_193_ok':'fp_210_ok'
  return called.length===1?{content:[{type:'text',text:value}]}:{structuredContent:{result:value}}
 },10)
 ok(called.join(',')==='search,execute'&&outcome.includes('verified'))
 for(const response of [{},{isError:true,content:[{type:'text',text:'fp_193_ok'}]},{content:[{type:'text',text:'fp_193_ok'}]},{structuredContent:{result:'wrong'}}]){
  let rejected=false
  try{await probeTools(async()=>response,10)}catch{rejected=true}
  ok(rejected)
 }
 ok(!skill('latest docker image').length)
 for(const [term,key] of [['README','doc'],['vitest','test'],['a11y','accessibility'],['typings','typescript']]){
  ok(skill(term).includes(key))
  ok(nextStep(key)!==nextStep())
 }
 ok(rank([{...i,labels:['good-first-issue']}],'any',Date.now(),true).length===1)
 ok(rank([{...i,comments:7}],'any')[0].comments===7)
 ok(rank([{...i,updated_at:'2030-01-01'}],'any',0)[0].score===0)
 return count+' checks passed'
}

const html="<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>FirstPatch</title>\n<style>\n*{box-sizing:border-box}body{margin:auto;max-width:920px;padding:4vw;color:#162f2a;background:#f5f6ee;font:16px/1.55 system-ui}header,form,article{display:flex;align-items:center;gap:12px;flex-wrap:wrap}header{justify-content:space-between;border-bottom:1px solid #c6cfc4;padding-bottom:16px}b{font-size:23px}small{letter-spacing:2px}h1{font:normal clamp(42px,7vw,74px)/1 Georgia;letter-spacing:-2px;margin:55px 0 12px}form{margin:28px 0}input,button,select{border:1px solid #abbfb2;border-radius:10px;padding:14px;font:inherit;color:inherit;background:white}input{flex:1;min-width:0}button{background:#174f42;color:white;cursor:pointer}button:disabled{opacity:.6}a{color:#12634f;font-weight:650}article{margin:12px 0;padding:20px;background:white;border-radius:14px;border:1px solid #dce1d8}article:first-of-type{background:#e4f5bf}article div{flex:1;min-width:180px;overflow-wrap:anywhere}p{margin:6px 0}details{margin:25px 0;font:14px/1.8 monospace;overflow-wrap:anywhere}summary{cursor:pointer}button:hover{background:#276f5e}\naside{display:grid;grid-template-columns:1fr auto;gap:0 14px;align-items:center}aside button{grid-column:2;grid-row:1/3;font-size:14px;padding:9px 13px}aside p{font-size:14px}input[type=checkbox]{accent-color:#174f42}input:not([type]){min-width:200px}button:focus-visible,a:focus-visible{outline:3px solid #d18613}pre{white-space:pre-wrap}main{padding-bottom:3em}#examples{display:flex;gap:8px;align-items:center;flex-wrap:wrap}#examples button{background:transparent;color:#174f42;border-radius:22px;font-size:14px;padding:4px 10px}#examples button:hover{background:#e4f5bf}@media(max-width:520px){form button{flex:1}aside{display:block}header small{font-size:10px}}\n</style><header><b>↗ FirstPatch</b><small>OPEN SOURCE · 07</small></header>\n<h1>Find your first issue.</h1><p>Enter a public npm package or GitHub repository. See open, unassigned issues and why each one fits.</p>\n<aside style=\"background:#e3ece2;padding:16px;margin-top:22px;border-radius:12px\"><strong>Produck router</strong><p id=\"status\" role=\"status\">Checking connection…</p><button id=\"check\" type=\"button\">Check again</button></aside><form><input aria-label=\"npm package or GitHub repository\" required placeholder=\"vite or vitejs/vite\" maxlength=\"250\" value=\"vite\"><select aria-label=\"Interest\"><option value=\"any\">Any skill</option><option value=\"doc\">Documentation</option><option value=\"test\">Testing</option><option value=\"accessibility\">Accessibility</option><option value=\"typescript\">TypeScript</option></select><button>Find issues ↗</button><label style=\"flex-basis:100%\"><input type=\"checkbox\" id=\"strict\"> Require Produck for all GitHub calls</label><label><input type=\"checkbox\" id=\"first\"> Only show beginner-labelled issues</label></form>\n<nav id=\"examples\">Try a project</nav><main aria-live=\"polite\"></main>\n<script>\n/* PUBLIC_FUNCTIONS */\nasync function browserGet(url){\n const result=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)})\n if(!result.ok)throw Error(result.status===404?'Project not found. Check the package or repository name.':new URL(url).hostname+' returned '+result.status+'. Please try again later.')\n return result.json()\n}\nconst $=s=>document.querySelector(s), main=$('main')\nfunction add(tag,text,parent=main,url){\n const el=document.createElement(tag);el.textContent=text;parent.append(el)\n if(url){el.href=url;el.target='_blank';el.rel='noopener noreferrer'}\n return el\n}\nasync function check(){\n const btn=$('#check');btn.disabled=true\n $('#status').textContent='Checking MCP tools and a public GitHub lookup…'\n try{\n const report=await (await fetch('/health')).json()\n $('#status').textContent=report.error||report.message\n if(report.cached)$('#status').textContent+=' · cached up to 30s';if(report.configured===false){$('#strict').disabled=true;$('#strict').checked=false}\n }catch{$('#status').textContent='Server unavailable'}\n finally{btn.disabled=false}\n}\nfor(const example of ['vite','facebook/react','microsoft/vscode']){\n const btn=add('button',example,$('#examples'))\n btn.onclick=()=>{$('input').value=example;$('input').focus()}\n}\n$('#check').onclick=check\ncheck()\n$('form').onsubmit=async e=>{\n e.preventDefault();const btn=$('form button');btn.disabled=true;main.textContent='Checking package metadata and repository activity…'\n try{\n const input={name:$('input').value.trim(),focus:$('select').value,strict:Number($('#strict').checked),first:Number($('#first').checked)}\n let r=await (await fetch('/scan?'+new URLSearchParams(input))).json()\n if(!input.strict&&r.error&&/limit reached|returned 5|fetch failed|timeout|aborted|returned 403/i.test(r.error)){\n  main.textContent='Server lookup unavailable. Checking public sources from your browser…'\n  const reason=r.error\n  r=await scan(input.name,input.focus,browserGet,null,false,input.first)\n  r.mode='Browser · public GitHub'\n  r.trace=['Server lookup: '+reason,...r.trace.filter(line=>!line.startsWith('Public mode'))]\n }\n main.replaceChildren()\n if(r.error)throw Error(r.error)\n add('h2',r.repo+(r.version?' · v'+r.version:''))\n add('p',r.mode+(r.cached?' · cached up to 2 min':'')+' · '+new Date(r.checked).toLocaleString())\n add('a',r.guide?'Read contribution guide ↗':'Check repository instructions ↗',main,r.guide||r.base)\n add('p','Checked '+r.sample+' recent entries, including pull requests. Check comments before claiming an issue.')\n if(!r.items.length)add('p','No matches in this sample. Try clearing the beginner filter or choosing a different repository.')\n if(r.items.length){\n const save=add('button','Save shortlist')\n save.onclick=()=>{\n const lines=[r.repo,r.base,r.mode,r.checked,...r.trace,r.guide||'Check README for contribution instructions',...r.items.map(i=>'#'+i.number+' '+i.title+'\\n'+r.base+'/issues/'+i.number+'\\n'+i.reasons.join(' · ')+'\\n'+i.step)]\n const a=document.createElement('a')\n a.href=URL.createObjectURL(new Blob([lines.join('\\n\\n')],{type:'text/plain'}))\n a.download='FirstPatch-shortlist.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)\n }\n }\n for(const i of r.items){\n const row=add('article',''),box=add('div','',row)\n const url=r.base+'/issues/'+i.number\n add('a','#'+i.number+' '+i.title,box,url)\n add('p',i.reasons.join(' · ')||'Open and unassigned',box)\n if(i.comments!==null)add('p',i.comments+' comments · '+(i.comments?'Check for volunteers before starting':'No comments at scan time'),box)\n const detail=add('details','',box)\n add('summary','Suggested first step',detail)\n add('p',i.step,detail)\n const copy=add('button','Copy plan',row)\n copy.onclick=async()=>{const plan=[i.title,url,'1. Read '+(r.guide||r.base),'2. Check comments and confirm scope with the maintainer.','3. '+i.step,'4. Make one change and run the project checks.'].join('\\n');try{await navigator.clipboard.writeText(plan);copy.textContent='Copied ✓'}catch{add('pre',plan,box)}}\n }\n const log=add('details','');add('summary','View API trace',log);r.trace.forEach(t=>add('p',t,log))\n }catch(err){main.textContent=err.message}finally{btn.disabled=false}\n}\n</script></html>".replace('/* PUBLIC_FUNCTIONS */',()=>[repoOf,skill,nextStep,rank,valid,scan,mode].map(fn=>fn.toString()).join('\n'))

// A deployment check targets the currently serving release, never arbitrary URLs.
async function smoke(){
 const base='https://firstpatch.onrender.com'
 async function visit(path){
  const response=await fetch(base+path,{headers:{'Sec-Fetch-Site':'same-origin'},redirect:'error',signal:AbortSignal.timeout(18000)})
  if(!response.ok)throw Error(path.split('?')[0]+' HTTP '+response.status+' '+(await response.json().catch(()=>({}))).error)
  return response
 }
 const home=await (await visit('/')).text()
 if(!home.includes('Find your first issue')||!home.includes('Find issues'))throw Error('Homepage mismatch')
 const ready=await (await visit('/ready')).json()
 if(!ready.ok)throw Error('Readiness check failed')
 console.log('Public homepage and readiness verified',ready.version)
 const health=await (await visit('/health')).json()
 if(health.error)throw Error('Router health unavailable')
 console.log('Public router configured:',health.configured)
 if(health.configured)return
 const scanResult=await (await visit('/scan?name=vite&focus=test')).json()
 if(scanResult.repo?.toLowerCase()!=='vitejs/vite'||!Array.isArray(scanResult.items)||!scanResult.version)throw Error('Unexpected vite scan result')
 console.log('Public vite scan verified',scanResult.version,scanResult.repo,scanResult.sample,'entries',scanResult.items.length,'matches',scanResult.mode)
}
if(process.argv.includes('--test')){
 console.log(await test())
 if(process.env?.RENDER_SERVICE_ID==='srv-dcr702ks728c73f9e8lg')await smoke().catch(e=>console.warn('Previous release smoke check:',e.message))
}
else if(process.argv.includes('--smoke'))await smoke()
else if(process.argv.includes('--mcp-check')){
 try{
  if(!process.env.PRODUCK_API_KEY)throw Error('PRODUCK_API_KEY is missing from this terminal.')
  const router=makeRouter()
  console.log(await router.check())
  console.log(await router.probe())
 }catch(e){console.error('MCP check failed · '+e.message);process.exitCode=1}
}
else if(process.argv.includes('--doctor')){
 try{console.log(await doctor(process.env.PRODUCK_API_KEY?makeRouter():null))}
 catch(e){console.error('Produck check failed · '+e.message);process.exitCode=1}
}
else {
 const hosted=Boolean(process.env.RENDER)
 const port=Number(process.env.PORT||4173)
 const host=hosted?'0.0.0.0':'127.0.0.1'
 const cache=new Map()
 let budget=15,reset=Date.now()+60000,active=0
 createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self' https://api.github.com https://registry.npmjs.org; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
 const json=(status,data)=>res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(data))
 if(!hosted&&req.headers.host!==host+':'+port)return res.writeHead(403).end()
 if(!['GET','HEAD'].includes(req.method))return res.writeHead(405).end()
 if(req.url.length>1200)return res.writeHead(414).end()
 try{
 const u=new URL(req.url,'http://localhost')
 if(u.pathname==='/ready')return json(200,{ok:true,version:'0.7.0'})
 if(u.pathname==='/')return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html)
 if(req.headers['sec-fetch-site']!=='same-origin'||req.method!=='GET')return res.writeHead(403).end()
 if(!['/scan','/health'].includes(u.pathname))return res.writeHead(404).end()
 const configured=!!process.env.PRODUCK_API_KEY
 if(u.pathname==='/health'&&!configured)return json(200,{configured,message:'Public mode · GitHub and npm directly. Produck app key unavailable.'})
 const name=(u.searchParams.get('name')||'').trim()
 const focus=u.searchParams.get('focus')||'any'
 const strict=u.searchParams.get('strict')==='1',first=u.searchParams.get('first')==='1'
 if(u.pathname==='/scan'&&(!name||name.length>250||!['any','doc','test','typescript','accessibility'].includes(focus)))return json(400,{error:'Check the project name and interest.'})
 const key=u.pathname==='/health'?'health':JSON.stringify([name,focus,strict,first])
 const saved=cache.get(key)
 if(saved&&saved.until>Date.now())return json(200,{...saved.data,cached:true})
 if(Date.now()>=reset){budget=15;reset=Date.now()+60000}
 if(active>=3||budget<=0)return json(429,{error:'Busy right now. Try again in a minute.'})
 budget--;active++
 try{
 const router=configured?makeRouter():null
 const data=key==='health'?{configured,message:await doctor(router)}:await scan(name,focus,get,router,strict,first)
 if(cache.size>=60)cache.delete(cache.keys().next().value)
 cache.set(key,{data,until:Date.now()+(key==='health'?30000:120000)})
 return json(200,data)
 }finally{active--}
 }catch(e){return json(400,{error:e.message.slice(0,180)})}
 }).listen(port,host,()=>console.log('FirstPatch ready on port '+port))
}

