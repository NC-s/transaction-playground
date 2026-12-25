import {readOptions, scenarios, simulate, decision} from '../engine/lab.mjs'
import {labels} from './labels.mjs'
const $=id=>document.getElementById(id)
const paths={
 down:'M5 9l7 7 7-7',race:'M3 5h3q3 0 6 7t6 7h3m-4-4 4 4-4 4M3 19h3q2 0 4-4m4-6q2-4 4-4h3m-4-4 4 4-4 4',
 undo:'M9 5 3 11l6 6M3 11h12a6 6 0 0 1 6 6v2',retry:'M3 4v6h6M3 10a9 9 0 1 1 1 7',reset:'M3 4v6h6M3 10a9 9 0 1 1 1 7 M12 8v5l3 2',
 db:'M3 6a9 3.5 0 1 1 18 0 9 3.5 0 1 1-18 0v12a9 3.5 0 0 0 18 0V6m-18 6a9 3.5 0 0 0 18 0',
 info:'M12 21a9 9 0 1 0 0-18 9 9 0 1 0 0 18M12 11v5m0-9v.5',lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 15v2',
 receipt:'M5 3h14v18l-4-2-3 2-3-2-4 2zM9 8h6M9 12h6',back:'M7 5v14m11-14-9 7 9 7z',next:'M17 5v14M6 5l9 7-9 7z',end:'M20 5v14M3 6l7 6-7 6zM11 6l7 6-7 6z',
 play:'M6 4l13 8-13 8z',pause:'M6 5h3v14H6zm9 0h3v14h-3z',log:'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
 compare:'M4 20V9h3v11zM11 20V3h3v17zM18 20V6h3v14z',chev:'M9 5l7 7-7 7',wait:'M12 21a9 9 0 1 0 0-18 9 9 0 1 0 0 18M12 7v5l3 2',
 arrow:'M4 12h16m-6-6 6 6-6 6',left:'M20 12H4m6-6-6 6 6 6',check:'m4 12 5 5L20 6'
}
const svg=name=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[name]+'"/></svg>'
document.querySelectorAll('i[data-icon]').forEach(e=>e.outerHTML=svg(e.dataset.icon))

let {zh,scenario,mode}=readOptions(location.search,navigator.language)
let position=0,frames=[],timer=null,rate=1,extra=[],notice=null
const t=k=>labels[k][+zh]
const buyers=['A','B']
const pad=i=>String(i).padStart(2,'0')
const text=(id,str)=>{$(id).textContent=str}
const web=['https:','http:'].includes(location.protocol)
// Serialize only validated settings. The offline clipboard never sees a path.
const setup=()=>'?'+new URLSearchParams({lang:zh?'zh-Hant':'en',scenario,strategy:mode})
const link=()=>web ? location.origin+location.pathname+setup() : setup()
function saveLink(){
 try{history.replaceState(null,'',setup())}catch{/* Some local file handlers disallow replaceState. */}
 $('fallback').hidden=true
 text('copied','')
}
$('share').onclick=async()=>{
 const url=link()
 $('fallback').hidden=true
 clearTimeout(notice)
 try{
  await navigator.clipboard.writeText(url)
  text('copied',t(web?'copied':'setupCopied'))
  notice=setTimeout(()=>text('copied',''),2500)
 }catch{
  text('copied',t(web?'manual':'setupManual'))
  $('fallback').value=url
  $('fallback').hidden=false
  $('fallback').select()
 }
}
function initPanel(){
 document.documentElement.lang=zh?'zh-Hant':'en'
 document.title=t('title')+' · NC-s'
 document.querySelectorAll('[data-t]').forEach(e=>e.textContent=t(e.dataset.t))
 document.querySelectorAll('[data-hint]').forEach(e=>{
  e.title=t(e.dataset.hint);e.setAttribute('aria-label',e.title)
 })
 if(!web){
  text('share',t('setup'))
  $('fallback').setAttribute('aria-label',t('setup'))
  $('fallback').title=t('setup')
 }
 text('language',zh?'English':'繁中')
 $('language').lang=zh?'en':'zh-Hant'
 $('decision').title=t('focus')
 $('scenario').replaceChildren()
 for(const id of ['checkouts','diagnosis']){
  const group=document.createElement('optgroup')
  group.label=t(id)
  for (const [name,config] of Object.entries(scenarios)){
   if (Boolean(config.kind)===(id==='checkouts')) group.append(new Option(t(name),name))
  }
  $('scenario').append(group)
 }
 $('scenario').value=scenario
}
function cards(){
 const audit=scenario==='deadlock', duplicate=scenario==='concurrent'
 const retryable=!!scenarios[scenario].kind
 const keys=audit?['held','need','attempt']:['key',duplicate?'payload':'read','write','receipt']
 const cols={'store':audit?t('graph'):t('store'),availableTitle:audit?t('locks'):t('left'),
  lot:audit?'07 + 08':t('batch')+' 07',lockTitle:audit?t('batch')+' 7':t('owner'),orderTitle:audit?t('batch')+' 8':t('orders')}
 for (const [id,value] of Object.entries(cols)) text(id,value)
 for(const w of buyers){
  const name=duplicate?t(w==='A'?'first':'second'):w==='A'?'Mira':'Noah'
  $(w).innerHTML='<div class="over"><h2><span class="mark">'+w+'</span><span class="name">'+name+
   '</span></h2>'+(retryable?'<button class="retry" id="'+w+'retry">'+svg('retry')+
   t('retryAction')+'</button>':'')+'</div><div class="status" id="'+w+'status"></div><dl>'+
   keys.map(k=>'<dt>'+t(k)+'</dt><dd id="'+w+k+'"></dd>').join('')+'</dl>'
  if(retryable){
   $(w+'retry').setAttribute('aria-label',t('retryAction')+' '+name)
   $(w+'retry').onclick=()=>{
    if(position!==frames.length-1)return
    extra.push(w)
    rebuild()
    seek(frames.length-1)
    $(w+'retry').focus({preventScroll:true})
   }
  }
 }
}
function comparison(p){
 const last=simulate(scenario,p).at(-1).state
 const ids=Object.values(last.receipts)
 if(scenario==='deadlock') return [t(last.aborts?'rolled':'orderedDone'),last.aborts?'warn':'good']
 if(scenario==='isolation') return [t(p==='rc'?'latest':'restart'),'']
 if(scenario==='concurrent') return [t({match:'repeat',mismatch:'invalid',newkey:'unavailable',takeover:'rescued'}[p]),p==='mismatch'?'warn':'good']
 const winners=ids.map(id=>id==='R-101'?'A':'B')
 return [winners.join(' + ')+' · '+t(ids.length===2?'two':'one'),ids.length===2?'bad':'good']
}
function rebuild(){
 const config=scenarios[scenario],kind=config.kind||scenario
 frames=simulate(scenario,mode,extra)
 $('seek').max=frames.length-1
 $('guard').innerHTML=config.options.map(p=>
  '<button data-mode="'+p+'" aria-pressed="'+(p===mode)+'">'+t(p)+'</button>').join('')
 $('guard').dataset.size=config.options.length
 $('guard').dataset.scenario=scenario
 $('guard').querySelectorAll('button').forEach(btn=>btn.onclick=()=>{
  const inspecting=position===decision(frames)&&position!==frames.length-1
  mode=btn.dataset.mode
  reset(inspecting?'decision':position===frames.length-1?'last':'start')
  $('guard').querySelector('[aria-pressed=true]').focus({preventScroll:true})
 })
 text('summary',t(kind+'Story'))
 text('strategy',t(mode+'Hint'))
 $('events').innerHTML=frames.map((f,i)=>
  '<li><button class="event" data-who="'+f.who+'" data-step="'+i+'"><span>'+pad(i)+'</span><span class="badge">'+
  f.who+'</span><span>'+f.title[+zh]+'</span><span class="mono">'+f.op+'</span></button></li>').join('')
 $('results').innerHTML=config.options.map(p=>{
  const [outcome,tone]=comparison(p)
  return '<div class="result '+(p===mode?'chosen':'')+'"><button data-show="'+p+'">'+t(p)+svg('chev')+
   '</button><span class="mono" data-tone="'+tone+'">'+outcome+'</span></div>'
 }).join('')
 text('rule',t(kind==='race'?(mode==='unsafe'?'problem':'rule'):kind+'Rule'))
 cards()
 saveLink()
}
function display(){
 const f=frames[position],s=f.state,last=frames.length-1,finished=position===last
 const issued=Object.keys(s.receipts).length
 const broken=s.stock+issued!==1
 const risk=mode==='unsafe'&&s.A.seen?.qty===1&&s.B.seen?.qty===1&&
  ['readStock','pending','waiting','reserved'].includes(s.B.status)&&s.A.status!=='failed'
 const audit=scenario==='deadlock'
 const deadlockStatus=s.cycle?'detected':s.aborts?'recovered':'avoided'
 $('health').dataset.tone=broken||s.cycle?'bad':risk?'warn':''
 text('health',t(audit?deadlockStatus:broken?'broken':risk?'unsafeRisk':'healthy'))
 const locked=audit?Object.values(s.holders).filter(Boolean).length:0
 text('count',audit?locked:s.stock)
 $('count').parentNode.dataset.empty=audit?s.cycle:s.stock===0
 text('version',audit?(s.aborts?'40P01':''):('v'+s.v))
 text('owner',(audit?s.holders[7]:s.owner)||t('free'))
 text('orders',audit?s.holders[8]||t('free'):issued)
 const formula=t('totals')+' · '+s.stock+' + '+issued+' = '+(s.stock+issued)+(broken?' ≠ 1':'')
 const waits=buyers.filter(w=>s[w].need).map(w=>w+' → '+(s.holders[s[w].need]||t('free')))
 text('takeaway',audit?(waits.join(' · ')||t(deadlockStatus)):formula)
 $('takeaway').dataset.tone=broken||s.cycle?'bad':''
 $('decision').setAttribute('aria-pressed',position===decision(frames))
 for(const w of buyers){
  const lane=s[w],status=lane.status
  $(w).dataset.active=f.who===w
  text(w+'status',t(status))
  $(w+'status').dataset.tone=['waiting','conflict','lost'].includes(status)?'warn':
   ['failed','declined','rejected'].includes(status)?'bad':['done','reused'].includes(status)?'good':''
  if(audit){
    text(w+'held',lane.held.join(' + ')||'—')
    text(w+'need',lane.need||'—')
    text(w+'attempt',lane.attempt)
  }else{
    text(w+'key',lane.key)
    if(lane.payload)text(w+'payload',zh?(lane.payload==='Student'?'學生':'正價'):lane.payload)
    else text(w+'read',lane.seen?lane.seen.qty+' · v'+lane.seen.v:'—')
    text(w+'write',lane.stage??'—')
    text(w+'receipt',lane.receipt==='staged'?t('staged'):lane.receipt||'—')
    const retry=$(w+'retry')
    if(retry){
     retry.disabled=!finished
     retry.title=t(finished?'retryReady':'retryHint')
    }
  }
  const wire=$('w'+w.toLowerCase())
  const flow=status==='waiting'?'wait':s.owner===w||lane.held?.length?'lock':''
  wire.dataset.flow=flow
  wire.innerHTML='<b>'+svg(flow||(['done','reused'].includes(status)?'check':w==='A'?'arrow':'left'))+'</b>'
 }
 text('actor',f.who==='S'?'SYS':'TX '+f.who)
 $('actor').dataset.who=f.who
 text('event',f.title[+zh])
 text('message',f.body[+zh])
 // Only fixed SQL in the model is displayed. Escape text before highlighting.
 $('sql').innerHTML=f.sql.replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replace(/\b(RETURNING|CONFLICT|ON|UPDATE|SELECT|FROM|WHERE|FOR|BEGIN|SET|COMMIT|ROLLBACK|INSERT|INTO|VALUES|AND)\b/g,'<b>$1</b>')
  .replace(/'[^']*'/g,'<i>$&</i>')
 $('seek').value=position
 $('seek').style.setProperty('--pct',position/last*100+'%')
 text('progress',pad(position)+' / '+pad(last))
 $('play').innerHTML=svg(timer?'pause':'play')+t(timer?'pause':finished?'replay':'play')
 $('back').disabled=position===0
 $('end').disabled=$('next').disabled=finished
 text('speed',rate+'×')
 $('speed').title=t('speed')
 $('speed').setAttribute('aria-label',t('speed')+' '+rate+'×')
 const list=$('events')
 const buttons=list.querySelectorAll('button')
 buttons.forEach((e,i)=>{
  e.classList.toggle('future',i>position)
  if(i===position)e.setAttribute('aria-current','step')
  else e.removeAttribute('aria-current')
 })
 const active=buttons[position].getBoundingClientRect(),bounds=list.getBoundingClientRect()
 if(active.top<bounds.top)list.scrollTop+=active.top-bounds.top
 else if(active.bottom>bounds.bottom)list.scrollTop+=active.bottom-bounds.bottom
}
function pause(){clearInterval(timer);timer=null}
function seek(i){
 pause()
 position=Math.max(0,Math.min(i,frames.length-1))
 display()
}
function run(){
 if(position===frames.length-1)position=0
 timer=setInterval(()=>{
  position++
  if(position===frames.length-1)pause()
  display()
 },1650/rate)
 display()
}
$('play').onclick=()=>timer?seek(position):run()
$('reset').onclick=()=>reset('start')
$('back').onclick=()=>seek(position-1)
$('next').onclick=()=>seek(position+1)
$('end').onclick=()=>seek(frames.length-1)
$('seek').oninput=e=>seek(Number(e.target.value))
$('speed').onclick=()=>{
 rate=rate===1 ? 2 : rate===2 ? 0.5 : 1
 if(timer){pause();run()}else display()
}
$('events').onclick=e=>{
 const btn=e.target.closest('[data-step]')
 if(btn)seek(+btn.dataset.step)
}
$('jump').onclick=()=>{$('outcomes').focus();$('outcomes').scrollIntoView({block:'nearest'})}
function reset(location='start'){
 pause()
 extra=[]
 rebuild()
 seek(location==='last'?frames.length-1:location==='decision'?decision(frames):0)
}
$('results').onclick=e=>{
 const btn=e.target.closest('[data-show]')
 if(!btn)return
 mode=btn.dataset.show
 reset('last')
 $('play').focus({preventScroll:true})
 $('lab').scrollIntoView({block:'center'})
}
$('decision').onclick=()=>{
 seek(decision(frames))
 $('lab').scrollIntoView({block:'center'})
}
$('language').onclick=()=>{zh=!zh;initPanel();rebuild();display()}
$('scenario').onchange=e=>{
 scenario=e.target.value
 const config=scenarios[scenario]
 mode=config.start||config.options[0]
 reset(scenario==='overselling'?'last':'start')
}
initPanel()
reset(scenario==='overselling'?'last':'start')
