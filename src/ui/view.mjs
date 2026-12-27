import {readOptions, scenarios, simulate, decision, retryLimit} from '../engine/lab.mjs'
import {auditStatus} from '../scenarios/deadlock.mjs'
import {compareSales} from '../engine/compare.mjs'
import {labels,refundHints} from './labels.mjs'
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

const initial=readOptions(location.search,navigator.language)
let {zh,scenario,mode,compare,recovery}=initial
let inspecting=false
let position=0,frames=[],timer=null,rate=initial.speed||1,extra=initial.retries||[],notice=null
const t=k=>labels[k][+zh]
const buyers=['A','B']
const pad=i=>String(i).padStart(2,'0')
const text=(id,str)=>{$(id).textContent=str}
const web=['https:','http:'].includes(location.protocol)
// Serialize only validated settings. The offline clipboard never sees a path.
function setup(){
 const params=new URLSearchParams({lang:zh?'zh-Hant':'en',scenario,strategy:mode})
 if(compare)params.set('compare',compare)
 if(rate!==1)params.set('speed',rate)
 if(inspecting && position===frames.length-1)params.set('focus','turn')
 if(recovery)params.set('recovery',recovery)
 if(extra.length)params.set('retries',extra.join(''))
 // Preserve compact legacy URLs when the cursor is already at the default.
 if(position!==defaultPosition() || compare || extra.length || recovery)params.set('step',position)
 return '?'+params
}
function defaultPosition(){
 return scenario==='overselling' || recovery || extra.length ? frames.length-1 : 0
}
const link=()=>web ? location.origin+location.pathname+setup() : setup()
function saveLink(){
 const query=setup()
 try{if(location.search!==query || location.hash)history.replaceState(null,'',query)}catch{/* Some local file handlers disallow replaceState. */}
 $('fallback').hidden=true
 text('copied','')
}
$('share').onclick=async()=>{
 if(timer)seek(position)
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
  $('fallback').setAttribute('aria-label',t('setup'))
  $('fallback').title=t('setup')
 }
 updateNavigation(zh)
 $('decision').title=t('focus')
 $('scenario').replaceChildren()
 for(const id of ['checkouts','diagnosis']){
  const group=document.createElement('optgroup')
  group.label=t(id)
  for (const [name,config] of Object.entries(scenarios)){
   if (Boolean(config.kind || name==='compensation')===(id==='checkouts')) group.append(new Option(t(name),name))
  }
  $('scenario').append(group)
 }
 $('scenario').value=scenario
}
function cards(){
 const audit=scenario==='deadlock', duplicate=scenario==='concurrent'
 const skew=scenario==='write-skew', payment=scenario==='compensation'
 const cols=audit?[t('graph'),t('locks'),'07 + 08',t('batch')+' 7',t('batch')+' 8']:
  skew?[t('roster'),t('onDuty'),t('shift')+' 01','A · Mira','B · Noah']:
  payment?[t('settlement'),t('net'),'USD',t('refunds'),t('orders')]:
  [t('store'),t('left'),t('batch')+' 07',t('owner'),t('orders')]
 ;['store','availableTitle','lot','lockTitle','orderTitle'].forEach((id,i)=>text(id,cols[i]))
 for(const w of buyers){
  const retryable=!!scenarios[scenario].kind || (payment && w==='A')
  const name=payment?t(w==='A'?'worker':'provider'):duplicate?t(w==='A'?'first':'second'):w==='A'?'Mira':'Noah'
  const keys=payment?(w==='A'?['orderId','write','refundKey','attempts']:['charge','amount','returned','refund']):
    scenario==='isolation' && w==='B'?['readBefore','readAfter','readAgain','receipt']:
    skew?['saw','planned','attempt']:audit?['held','need','attempt']:['key',duplicate?'payload':'read','write','receipt']
  const action=t(payment?'tryRefund':'retryAction')
  $(w).innerHTML='<div class="over"><h2><span class="mark">'+w+'</span><span class="name">'+name+
   '</span></h2>'+(retryable?'<button class="retry" id="'+w+'retry">'+svg('retry')+
   action+'</button>':'')+'</div><div class="status" id="'+w+'status"></div><dl>'+
   keys.map(k=>'<dt>'+t(k)+'</dt><dd id="'+w+k+'"></dd>').join('')+'</dl>'
  if(retryable){
   $(w+'retry').setAttribute('aria-label',action+' '+name)
   $(w+'retry').onclick=()=>{
    if(payment && canRetry(frames[position])) {
     // Follow the recorded retry path from the failed delivery.
     seek(position+2)
     return
    }
    if(position!==frames.length-1 || extra.length>=retryLimit || (payment && !frames[position].state.payment.reconciled))return
    extra.push(w)
    rebuild()
    seek(frames.length-1)
    $(w+'retry').focus({preventScroll:true})
   }
  }
 }
}
const canRetry=f=>['503','TIMEOUT'].includes(f.op)
function displayVault(s) {
 const issued=Object.keys(s.receipts).length
 const badge=(name,tone,headline,empty,version,owner,orders,detail)=>{
  text('health',t(name))
  $('health').dataset.tone=tone
  text('count',headline)
  $('count').parentNode.dataset.empty=empty
  text('version',version)
  text('owner',owner)
  text('orders',orders)
  text('takeaway',detail)
  $('takeaway').dataset.tone=tone
 }
 if(s.payment){
  const p=s.payment,net=p.captured-p.refunded
  const due=net>0 && s.intent.cancelled
  const status=s.orderResult==='pending'?'unresolved':s.orderResult==='sold'?'ticketed':['unlinked','located'].includes(s.A.status)?s.A.status:s.A.status==='manualReview'?'manualReview':p.reconciled?'reconciled':p.refund?'review':due?'outstanding':net?'paid':'ready'
  const formula=t('cashFlow')+' · $'+p.captured+' − $'+p.refunded+' = $'+net+' · '+t('left')+' '+s.stock
  badge(status,due?'bad':s.orderResult==='pending'?'warn':p.refund&&!p.reconciled?'warn':'','$'+net,!net,'USD',Object.keys(s.refunds).length,issued,formula)
 } else if(s.roster) {
  const count=buyers.filter(w=>s.roster[w]).length
  const duty=w=>t(s.roster[w]?'onDuty':'offDuty')
  badge(count?'coverage':'noCoverage',count?'':'bad',count,!count,'',duty('A'),duty('B'),t('coverageRule')+' · '+count+' / 2')
 } else if(s.holders) {
  const status=auditStatus(s),locked=Object.values(s.holders).filter(Boolean).length
  const waits=buyers.filter(w=>s[w].need && s.holders[s[w].need]).map(w=>w+' → '+s.holders[s[w].need])
  const tone=s.cycle?'bad':['cycleBroken','retrying'].includes(status)?'warn':''
  badge(status,tone,locked,s.cycle,s.aborts?'40P01':'',s.holders[7]||t('free'),s.holders[8]||t('free'),waits.join(' · ')||t(status))
 } else {
  const broken=s.stock+issued!==1
  const risk=mode==='unsafe'&&s.A.seen?.qty===1&&s.B.seen?.qty===1&&
   ['readStock','pending','waiting','reserved'].includes(s.B.status)&&s.A.status!=='failed'
  const formula=t('totals')+' · '+s.stock+' + '+issued+' = '+(s.stock+issued)+(broken?' ≠ 1':'')
  badge(broken?'broken':risk?'unsafeRisk':'healthy',broken?'bad':risk?'warn':'',s.stock,s.stock===0,'v'+s.v,s.owner||t('free'),issued,formula)
 }
}

function displayPair(pair){
 let oversold=false
 pair.forEach(({frame,index,last,held},i)=>{
  const id=i?'other':'primary'
  const {stock,receipts}=frame.state
  const ids=Object.values(receipts),sum=stock+ids.length
  const bad=sum!==1
  oversold ||= bad
  const label=index===last?t('complete'):held?t('hold'):frame.who+' · '+frame.op
  text(id+'Step',pad(index)+' / '+pad(last))
  $(id+'Stats').innerHTML=
    '<dl class="tallies"><div><dt>'+t('store')+'</dt><dd data-stat="stock">'+stock+'</dd></div>'+
    '<div><dt>'+t('orders')+'</dt><dd data-stat="receipts">'+ids.length+'</dd></div></dl>'+
    '<div class="balance" data-tone="'+(bad?'bad':'good')+'"><b>'+t(bad?'broken':'healthy')+'</b>'+
    '<span class="mono">'+stock+' + '+ids.length+' = '+sum+(bad?' ≠ 1':'')+'</span></div>'+
    '<div class="issued">'+t('committed')+'<b>'+ (ids.join(' · ')||'—')+'</b></div>'+
    '<div class="pairEvent"><small>'+label+'</small><h3>'+frame.title[+zh]+'</h3><p>'+frame.body[+zh]+'</p></div>'+
    '<code></code>'
  $(id+'Stats').querySelector('code').textContent=frame.sql
 })
 text('health',t(oversold?'broken':'paired'))
 $('health').dataset.tone=oversold?'bad':''
 text('takeaway',t('pairRule'))
 $('takeaway').dataset.tone=oversold?'bad':''
}
function observations(run){
 // Slice at the selected event before rendering the live card. The outcome
 // panel below uses the full run, as explicitly labelled.
 const reads=run.filter(f=>f.who==='B' && f.op==='SELECT').map(f=>f.state.B.seen)
 const retry=run.find(f=>f.who==='B' && f.op==='RETRY')
 return [reads[0],reads[1],retry?.state.B.seen]
}
function comparison(p){
 const run=p===mode && !compare?frames:simulate(scenario,p)
 const last=run.at(-1).state
 const ids=Object.values(last.receipts)
 if(last.roster) return last.roster.B?[t('oneStays'),'good']:[t('nobody'),'bad']
 if(last.payment) {
  const {attempts,reconciled}=last.payment
  const result=last.orderResult==='sold'?t('ticketed'):last.orderResult==='pending'?t('unresolved'):last.A.status==='manualReview'?t('manualReview'):reconciled?t('refundOnce'):t('outstanding')
  return [result+' · '+attempts+' '+t(attempts===1?'sentOnce':'sent'),reconciled||last.orderResult==='sold'?'good':last.orderResult==='pending'?'warn':'bad']
 }
 if(scenario==='deadlock') return [t(last.aborts?'rolled':'orderedDone'),last.aborts?'warn':'good']
 if(scenario==='isolation'){
  const [first,second,retried]=observations(run)
  const path=[t('firstRead')+' '+first.qty,t('secondRead')+' '+second.qty]
  if(retried)path.push('40001',t('retryRead')+' '+retried.qty)
  path.push(t('finalRead')+' '+last.B.seen.qty)
  return [path.join(' → '),'']
 }
 if(scenario==='concurrent') return [t({match:'repeat',mismatch:'invalid',newkey:'unavailable',takeover:'rescued'}[p]),p==='mismatch'?'warn':'good']
 const winners=ids.map(id=>id==='R-101'?'A':'B')
 const suffix=p===mode && extra.length?' · '+t('retryCount')+' '+extra.length:''
 return [winners.join(' + ')+' · '+t(ids.length===2?'two':'one')+suffix,ids.length===2?'bad':'good']
}
function rebuild(){
 const config=scenarios[scenario],kind=config.kind||scenario
 frames=compare?compareSales(mode,compare):simulate(scenario,mode,extra,recovery)
 $('lab').dataset.scenario=scenario
 $('lab').dataset.paired=!!compare
 $('split').hidden=scenario!=='overselling'
 $('recovery').hidden=scenario!=='compensation'
 $('gapChoice').hidden=scenario!=='compensation'
 $('outcomes').dataset.scenario=scenario
 text('outcomeTiming',t(scenario==='isolation'?'snapshot':scenario==='compensation'?'timing':'finish'))
 $('split').setAttribute('aria-pressed',!!compare)
 $('duel').hidden=!compare
 if(compare){
  text('primaryTitle',t(mode))
  $('opponent').replaceChildren(...config.options.filter(p=>p!==mode).map(p=>new Option(t(p),p)))
  $('opponent').value=compare
 }
 $('seek').max=frames.length-1
 $('guard').innerHTML=config.options.map(p=>
  '<button data-mode="'+p+'" aria-pressed="'+(p===mode)+'">'+t(p)+'</button>').join('')
 $('guard').dataset.size=config.options.length
 $('guard').dataset.scenario=scenario
 $('guard').querySelectorAll('button').forEach(btn=>btn.onclick=()=>{
  if(mode===btn.dataset.mode)return
  if(compare===btn.dataset.mode)compare=mode
  mode=btn.dataset.mode
  reset((inspecting || mode==='capture-gap')?'decision':position===frames.length-1?'last':'start')
  $('guard').querySelector('[aria-pressed=true]').focus({preventScroll:true})
 })
 text('summary',t(kind+'Story'))
 if(scenario!=='compensation')text('strategy',t(compare?'compareHint':scenario==='write-skew'?(mode==='rr'?'skewRR':'skewSerial'):mode+'Hint'))
 text('timelineTitle',t(scenario==='compensation'?'auditLog':'timeline'))
 const logTitle=f=>f.pair?f.pair.map(p=>p.held?t(p.index===p.last?'complete':'hold'):p.frame.title[+zh]).join('  /  '):f.title[+zh]
 $('events').innerHTML=frames.map((f,i)=>
  '<li><button class="event" data-who="'+f.who+'" data-op="'+f.op+'" data-step="'+i+'"><span>'+pad(i)+'</span><span class="badge">'+
  (f.pair?'↔':f.who)+'</span><span>'+logTitle(f)+'</span><span class="mono">'+(f.pair?'':f.op)+'</span></button></li>').join('')
 $('results').innerHTML=config.options.map(p=>{
  const [outcome,tone]=comparison(p)
  return '<div class="result '+(p===mode?'chosen':'')+'"><button data-show="'+p+'">'+t(p)+svg('chev')+
   '</button><span class="mono" data-tone="'+tone+'">'+outcome+'</span></div>'
 }).join('')
 text('rule',t(kind==='race'?(mode==='unsafe'?'problem':'rule'):kind+'Rule'))
 cards()
}
function display(){
 const f=frames[position],s=f.state,last=frames.length-1,finished=position===last
 $('decision').setAttribute('aria-pressed',position===decision(frames))
 if(f.pair)displayPair(f.pair)
 else displaySingle(f,s,finished)
 displayControls(last,finished)
 saveLink()
}
function displayRecovery(f,s){
 const job=s.jobs[s.intent.charge]
 const p=s.payment
 const headline=p.attempts+' '+t(p.attempts===1?'sentOnce':'sent')+'  ·  '+t('refundOnce')+'  ·  '+t('net')+' $'+(p.captured-p.refunded)
 // Choose a message from this frame only. A strategy describes a possible
 // schedule, so it cannot tell us whether a refund has actually been sent.
 const stage=f.op==='REFUND' && p.refunded<p.captured?'PARTIAL':f.op
 text('strategy',p.reconciled?headline:refundHints[stage][+zh])
 $('lab').dataset.reconciled=p.reconciled
 text('providerState',p.refund||p.charge||'—')
 $('providerState').dataset.tone=p.refund?(p.refunded===p.captured?'good':'warn'):''

 text('intentState',s.intent.order+' · '+(s.intent.charge||'—'))
 text('workerState',t(s.worker))
 $('workerState').dataset.tone=s.worker==='offline'?'bad':'good'
 text('jobState',t(!job?'empty':job.review?'manualReview':job.done?'closed':'queuedJob'))
 $('jobState').dataset.tone=job?.review?'bad':job?.done?'good':job || s.worker==='offline'?'warn':''
 const advance={ABORT:'beforeCancel',PRESAVE:'lookupAction',LOOKUP:'saveAction',SCAN:'queueAction',SEND:'replyAction',RETRY:'replyAction'}
 const decisionAction={INTERRUPT:'checkOrder',CHECK:'saleReply',SOLD:'revisit'}
 const action=decisionAction[f.op] || (f.op==='CRASH'?'restart':f.op==='RESTART'?'recover':
   p.reconciled || job?.review?'crash':advance[f.op]?'advanceRefund':
   p.confirmed?'reconcile':canRetry(f)?'resend':job?'dispatch':'crash')
 $('gapChoice').hidden=s.orderResult==='pending'||f.op==='SOLD'
 if(action==='advanceRefund')text('advanceRefund',t(advance[f.op]))
 text('reconcileLabel',t(stage==='PARTIAL'?'verify':'closeJob'))
 text('crashLabel',t(s.payment.reconciled || job?.review?'crashAgain':'crash'))
 const moveFocus=$('recovery').contains(document.activeElement)
 for(const button of $('recovery').querySelectorAll('button')){
  button.hidden=button.id!==action && !(f.op==='CHECK' && button.id==='cancelReply')
 }
 if(moveFocus)$(action).focus({preventScroll:true})
}
function displaySingle(f,s,finished) {
 displayVault(s)
 for(const w of buyers){
  const lane=s[w],status=lane.status
  $(w).dataset.active=f.who===w
  text(w+'status',t(status))
  $(w+'status').dataset.tone=['unresolved','waiting','conflict','lost','unknown','refundFailed','queued','restarted','found'].includes(status)?'warn':
   ['failed','declined','rejected','crashed','partial','manualReview'].includes(status)?'bad':['ticketed','done','reused','refunded','reconciled','staying'].includes(status)?'good':''
  if(s.payment){
    const p=s.payment
    if(w==='A'){
     displayRecovery(f,s)
     text('AorderId',p.order)
     text('Awrite',lane.stage??'—')
     text('ArefundKey',s.intent.key)
     text('Aattempts',p.attempts)
     $('Aretry').disabled=!(finished && p.reconciled && extra.length<retryLimit || canRetry(f))
     $('Aretry').title=t(finished && extra.length>=retryLimit?'retryLimit':'retryRefundHint')
    }else{
     text('Bcharge',p.charge||'—')
     text('Bamount','$'+p.captured)
     text('Breturned','$'+p.refunded)
     text('Brefund',p.refund||'—')
    }
  }else if(scenario==='isolation' && w==='B'){
    const reads=observations(frames.slice(0,position+1))
    for(const [i,id] of ['BreadBefore','BreadAfter','BreadAgain'].entries()){
      const seen=reads[i]
      text(id,seen?seen.qty+' · v'+seen.v:'—')
      $(id).dataset.tone=seen && seen.v<s.v?'warn':''
    }
    text('Breceipt',lane.receipt||'—')
  }else if(s.roster){
    text(w+'saw',lane.seen??'—')
    text(w+'planned',lane.stage===false?t('offDuty'):'—')
    text(w+'attempt',lane.attempt)
  }else if(s.holders){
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
     retry.disabled=!finished || extra.length>=retryLimit
     retry.title=t(!finished?'retryHint':extra.length>=retryLimit?'retryLimit':'retryReady')
    }
  }
  const wire=$('w'+w.toLowerCase())
  const flow=status==='waiting'?'wait':s.owner===w||lane.held?.length?'lock':''
  wire.dataset.flow=flow
  wire.innerHTML='<b>'+svg(flow||(['done','reused'].includes(status)?'check':w==='A'?'arrow':'left'))+'</b>'
 }
 text('syntax',['INTERRUPT','CRASH','RESTART','PRESAVE'].includes(f.op)?t('process'):s.payment && ['CHECK','SOLD','LOOKUP','CAPTURE','SEND','RETRY','TIMEOUT','503','REFUND','REPLAY'].includes(f.op)?'API':'SQL')
 const workerStep=['INTERRUPT','CHECK','AUTHORIZE','CRASH','RESTART','SCAN','QUEUE','SEND','RETRY','RECONCILE','REVIEW'].includes(f.op)
 text('actor',s.payment?t(workerStep?'process':f.who==='A'?'worker':'provider'):f.who==='S'?'SYS':'TX '+f.who)
 $('actor').dataset.who=f.who
 text('event',f.title[+zh])
 text('message',f.body[+zh])
 // Only fixed SQL in the model is displayed. Escape text before highlighting.
 $('sql').innerHTML=f.sql.replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replace(/\b(RETURNING|CONFLICT|ON|UPDATE|SELECT|FROM|WHERE|FOR|BEGIN|SET|COMMIT|ROLLBACK|INSERT|INTO|VALUES|AND)\b/g,'<b>$1</b>')
  .replace(/'[^']*'/g,'<i>$&</i>')
}
function displayControls(last,finished){
 $('seek').value=position
 $('seek').setAttribute('aria-valuetext',position+' / '+last+' · '+(frames[position].pair?frames[position].pair.map(p=>p.frame.title[+zh]).join(' / '):frames[position].title[+zh]))
 $('seek').style.setProperty('--pct',position/last*100+'%')
 // A halted audit is a prefix. Only a deliberate operator action can extend it.
 const op=frames[position].op
 const gate=finished && ({
   CRASH:['stopped','restart','resumeAction'],
   RESTART:['scanDue','recover','scanAction'],
   INTERRUPT:['stopped','checkOrder','checkAction'],
   CHECK:['chooseResult','','step']
 })[op]
 text('progress',gate?t(gate[0]):pad(position)+' / '+pad(last))
 $('next').dataset.gate=gate?gate[1]:''
 text('nextLabel',t(gate?gate[2]:'step'))
 if(gate)$('seek').setAttribute('aria-valuetext',t(gate[0])+' · '+frames[position].title[+zh])
 $('play').innerHTML=svg(timer?'pause':'play')+t(timer?'pause':finished?'replay':'play')
 $('back').disabled=position===0
 $('end').disabled=finished
 $('next').disabled=finished && !gate?.[1]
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
function seek(i,inspect=false){
 pause()
 inspecting=inspect
 position=Math.max(0,Math.min(i,frames.length-1))
 display()
}
function run(){
 inspecting=false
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
$('next').onclick=()=>{
 const gate=$('next').dataset.gate
 if(!gate)return seek(position+1)
 $(gate).click()
 $('recovery').scrollIntoView({block:'nearest'})
}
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
 recovery=undefined
 rebuild()
 seek(location==='last'?frames.length-1:location==='decision'?decision(frames):0,location==='decision')
}
// Extend a stopped audit only when the operator acts. On replay, follow
// the existing branch so inspecting a past crash preserves extra retries.
function recoverTo(stage,op){
 const index=frames.findIndex(f=>f.op===op)
 if(index>=0 && recovery && position<=index){
  seek(index)
  return
 }
 pause()
 recovery=stage
 extra=[]
 rebuild()
 seek(frames.findIndex(f=>f.op===op))
}
// On short screens keep the worker controls and current event together.
$('recovery').addEventListener('click',e=>{
 if(e.isTrusted && e.target.closest('button') && matchMedia('(max-width:800px)').matches){
  const top=$('recovery').getBoundingClientRect().top
  if(top<0 || top>90)$('recovery').scrollIntoView({block:'start'})
 }
})
// Choosing a different service reply starts a fresh branch. Inspecting the
// same path again retains the earlier retries, as for the ordinary crash.
$('beforeCancel').onclick=()=>{
 pause()
 recovery='before-cancel'
 extra=[]
 rebuild()
 seek(frames.length-1)
 $('checkOrder').focus({preventScroll:true})
 $('recovery').scrollIntoView({block:'nearest'})
}
$('checkOrder').onclick=()=>recoverTo('pending','CHECK')
$('revisit').onclick=()=>seek(frames.findIndex(f=>f.op==='CHECK'))
$('saleReply').onclick=()=>recoverTo('sold','SOLD')
$('cancelReply').onclick=()=>recoverTo('cancelled','AUTHORIZE')
$('crash').onclick=()=>recoverTo('crashed','CRASH')
$('restart').onclick=()=>recoverTo('restarted','RESTART')
$('recover').onclick=()=>recoverTo('recovered','QUEUE')
$('advanceRefund').onclick=()=>seek(position+1)
$('dispatch').onclick=()=>seek(frames.findIndex((f,i)=>i>position && f.who==='B'))
$('resend').onclick=()=>$('Aretry').click()
$('reconcile').onclick=()=>seek(frames.findIndex(f=>f.op==='RECONCILE' || f.op==='REVIEW'))
$('results').onclick=e=>{
 const btn=e.target.closest('[data-show]')
 if(!btn)return
 if(mode===btn.dataset.show && !compare)seek(frames.length-1)
 else{
  compare=undefined
  mode=btn.dataset.show
  reset('last')
 }
 $('play').focus({preventScroll:true})
 $('lab').scrollIntoView({block:'center'})
}
$('decision').onclick=()=>{
 seek(decision(frames),true)
 $('lab').scrollIntoView({block:'center'})
}
for(const id of ['en','zh']) {
 $(id).onclick=()=>{
  if(zh===(id==='zh'))return
  zh=id==='zh'
  initPanel()
  rebuild()
  display()
 }
}
$('split').onclick=()=>{
 compare=compare?undefined:mode==='atomic'?'unsafe':'atomic'
 reset(inspecting?'decision':position===frames.length-1?'last':'start')
}
$('opponent').onchange=e=>{
 compare=e.target.value
 reset(inspecting?'decision':position===frames.length-1?'last':'start')
}
$('scenario').onchange=e=>{
 compare=undefined
 scenario=e.target.value
 const config=scenarios[scenario]
 mode=config.start||config.options[0]
 reset(scenario==='overselling'?'last':'start')
}
initPanel()
rebuild()
const firstPosition=initial.step??defaultPosition()
seek(firstPosition,firstPosition===decision(frames) && (initial.focus||firstPosition!==frames.length-1))

function updateNavigation(chinese) {
  const locale = chinese ? 'zh-Hant' : 'en'
  const label = (english, traditional) => chinese ? traditional : english
  const home = document.getElementById('portfolio')
  home.href = 'https://nc-s.github.io/?lang=' + locale + '#projects'
  home.setAttribute('aria-label',label('Back to NC-s portfolio in a new tab','在新分頁返回 NC-s 作品集'))
  home.title = label('Back to portfolio','返回作品集')
  document.getElementById('backLink').textContent = label('Portfolio','作品集')
  document.getElementById('localCaption').textContent = label('Local simulation','本機模擬')
  for (const id of ['en','zh']) {
    document.getElementById(id).setAttribute('aria-pressed',String((id === 'zh') === !!chinese))
  }
  const share = document.getElementById('share')
  share.title = t(web?'share':'setup')
  share.setAttribute('aria-label',share.title)
  document.getElementById('shareText').textContent = share.title
}
