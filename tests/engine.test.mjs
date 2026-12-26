import test from 'node:test'
import assert from 'node:assert/strict'
import {readOptions, scenarios, simulate, decision} from '../src/engine/lab.mjs'
import {labels} from '../src/ui/labels.mjs'
import {compareSales} from '../src/engine/compare.mjs'
import {auditStatus} from '../src/scenarios/deadlock.mjs'

test('a clean visit lands on the unsafe checkout, and only valid route options are accepted',()=>{
  assert.deepEqual(readOptions(''),{scenario:'overselling',mode:'unsafe',zh:false})
  assert.deepEqual(readOptions('?lang=zh-Hant&scenario=deadlock&strategy=ordered'),{scenario:'deadlock',mode:'ordered',zh:true})
  assert.deepEqual(readOptions('?scenario=constructor&strategy=toString','zh-HK'),{scenario:'overselling',mode:'unsafe',zh:true})
  assert.equal(readOptions('?scenario=payment&strategy=rr').mode,'atomic')
  assert.throws(()=>simulate('overselling','cycle'),/Unknown/)
})

for(const [scenario,config] of Object.entries(scenarios)) {
  for(const mode of config.options) {
    test(scenario+' / '+mode+' · reproducible, bilingual, complete and unlocked',()=>{
      const steps=simulate(scenario,mode)
      assert.deepEqual(steps,simulate(scenario,mode))
      assert.equal(steps[0].op,'INIT')
      assert.ok(steps[decision(steps)].focus)
      for(const {state:s,title,body,sql} of steps) {
        for(const pair of [title,body,labels[s.A.status],labels[s.B.status]]) {
          assert.equal(pair.length,2)
          for(const str of pair) assert.ok(str?.length)
        }
        assert.ok(sql)
        assert.ok([0,1].includes(s.stock))
        if(mode!=='unsafe') assert.equal(Object.keys(s.receipts).length+s.stock,1)
      }
      const last=steps.at(-1).state
      assert.equal(last.owner,null)
      for (const name of ['A','B']) assert.equal(last[name].stage,null)
      assert.equal(Object.keys(last.claims||{}).length,0)
      assert.ok(Object.values(last.holders||{}).every(x=>x===null))
      const expected=['deadlock','compensation','write-skew'].includes(scenario)?0:mode==='unsafe'&&['overselling','lost-response'].includes(scenario)?2:1
      assert.equal(Object.keys(last.receipts).length,expected)
      assert.equal(last.v,expected)
      // Mutating the last frame cannot change a previous step or another experiment.
      last.A.key='discarded'
      assert.notEqual(steps[0].state.A.key,last.A.key)
      assert.notEqual(simulate(scenario,mode).at(-1).state.A.key,last.A.key)
    })
  }
}

test('all four strategies show B waiting, for different reasons',()=>{
  for(const mode of scenarios.overselling.options){
    const frames=simulate('overselling',mode)
    const wait=frames.find(f=>f.op==='WAIT')
    assert.equal(wait.who,'B')
    assert.equal(wait.state.owner,'A')
    assert.equal(wait.state.stock,1)
    if(mode==='atomic'){
      assert.match(wait.sql,/qty > 0/)
      assert.ok(!frames.some(f=>f.op==='SELECT'))
    }
    if(mode==='lock') assert.equal(wait.state.B.seen,null)
    if(['unsafe','version'].includes(mode)) assert.deepEqual(wait.state.A.seen,wait.state.B.seen)
    const end=frames.at(-1).state
    assert.equal(end.B.status,({unsafe:'done',lock:'sold',version:'conflict',atomic:'sold'})[mode])
  }
})

test('a payment rejection and a write failure discard staged state and unblock B',()=>{
  for(const scenario of ['payment','write-failure']) for(const mode of scenarios[scenario].options) {
    const frames=simulate(scenario,mode)
    const rollback=frames.findIndex(f=>f.op==='ROLLBACK')
    if(scenario==='payment')assert.equal(frames[rollback-1].op,'DECLINE')
    const {A,owner,stock,v,receipts}=frames[rollback].state
    assert.deepEqual([owner,stock,v,receipts,A.receipt,A.stage],[null,1,0,{},null,null])
    assert.equal(frames.at(-1).state.B.receipt,'R-102')
  }
})

test('recovery from a lost response, then repeated client retries, never charges stock again',()=>{
  for(const mode of scenarios['lost-response'].options){
    const before=simulate('lost-response',mode).at(-1)
    assert.equal(before.op,'REPLAY')
    const after=simulate('lost-response',mode,['A','B','A']).at(-1).state
    assert.equal(after.A.receipt,'R-101')
    assert.equal(after.v,before.state.v)
    assert.deepEqual(after.receipts,before.state.receipts)
  }
})

test('concurrent requests contend before A commits, compare payloads, and support takeover',()=>{
  for(const mode of scenarios.concurrent.options){
    const frames=simulate('concurrent',mode)
    const wait=frames.find(f=>f.op==='WAIT')
    const s=wait.state
    assert.equal(s.A.stage,0)
    assert.equal(s.B.status,'waiting')
    assert.deepEqual(s.receipts,{})
    assert.equal(s.claims[s.A.key],'A')
    assert.equal(s.A.key===s.B.key,mode!=='newkey')
    assert.match(wait.sql,mode==='newkey'?/UPDATE stock/:/INSERT INTO requests/)
    const last=frames.at(-1)
    assert.equal(last.op,({match:'REPLAY',mismatch:'409',takeover:'COMMIT',newkey:'ROLLBACK'})[mode])
    const {A,B}=last.state
    assert.equal(B.receipt,({match:'R-101',takeover:'R-102'})[mode]??null)
    if(mode==='mismatch') assert.notEqual(A.payload,B.payload)
    if(mode==='takeover') assert.equal(A.receipt,null)
  }
})

test('cyclic acquisition aborts one transaction and retries only after the survivor commits',()=>{
  const frames=simulate('deadlock','cycle')
  const i=frames.findIndex(f=>f.op==='40P01')
  assert.equal(frames[i-1].state.cycle,true)
  assert.equal(frames[i].state.cycle,false)
  assert.deepEqual(frames[i].state.B.held,[])
  assert.ok(frames.findIndex(f=>f.op==='COMMIT')<frames.findIndex(f=>f.op==='RETRY'))
  assert.equal(frames.at(-1).state.B.attempt,2)
  const ordered=simulate('deadlock','ordered')
  assert.ok(ordered.some(f=>f.op==='WAIT'))
  assert.ok(!ordered.some(f=>f.op==='40P01'||f.state.cycle))
  assert.equal(ordered.filter(f=>f.op==='COMMIT').length,2)
})

test('the second read and stale write in this schedule depend on the isolation level',()=>{
  for(const mode of ['rc','rr','serial']){
    const frames=simulate('isolation',mode)
    const second=frames[decision(frames)]
    assert.equal(second.state.stock,0)
    assert.equal(second.state.B.seen.qty,mode==='rc'?0:1)
    assert.equal(frames.some(f=>f.op==='40001'),mode!=='rc')
    assert.equal(frames.at(-1).state.B.seen.qty,0)
  }
})

test('each checkout exception highlights the event that caused it',()=>{
  for(const [story,op] of [['payment','DECLINE'],['write-failure','ROLLBACK'],['lost-response','COMMIT']]){
    for(const mode of scenarios[story].options){
      const frames=simulate(story,mode)
      const focus=frames[decision(frames)]
      assert.deepEqual([focus.who,focus.op],['A',op])
      if(story==='lost-response'){
        assert.equal(focus.state.A.receipt,'?')
        assert.equal(focus.state.receipts['REQ-01'],'R-101')
      }
    }
  }
})

test('recovery requires two successful commits after cycle detection',()=>{
  const frames=simulate('deadlock','cycle')
  assert.equal(auditStatus(frames[7].state),'cycleBroken')
  const retry=frames.findIndex(f=>f.op==='RETRY')
  for(let i=7;i<frames.length-1;i++)
    assert.equal(auditStatus(frames[i].state),i<retry?'cycleBroken':'retrying')
  assert.equal(auditStatus(frames.at(-1).state),'recovered')
  assert.equal(frames.filter(f=>f.op==='COMMIT').length,2)
})

test('a failed inventory transaction preserves the external charge until a single refund is verified',()=>{
  for(const mode of scenarios.compensation.options) {
    const run=simulate('compensation',mode)
    const {state:s}=run[decision(run)]
    assert.deepEqual([s.payment.captured,s.payment.refunded,s.stock,s.owner,s.A.stage],[40,0,1,null,null])
    const pending=run.find(f=>f.op==='QUEUE').state
    assert.equal(pending.payment.key,'RF-42')
    assert.ok(!pending.payment.reconciled)
    const firstResult=run.find(f=>['503','TIMEOUT','REFUND'].includes(f.op))
    assert.equal(firstResult.state.payment.refunded,mode==='refund-failed'?0:40)
    assert.equal(firstResult.state.payment.confirmed,mode==='refund-ok'?'RFND-1':null)
    assert.equal(firstResult.state.payment.reconciled,false)
    assert.equal(run.at(-1).op,'RECONCILE')
    assert.equal(run.at(-1).state.payment.attempts,mode==='refund-ok'?1:2)
    const retries=simulate('compensation',mode,['A','A','A'])
    for(const {state:{payment:p,refunds},op,sql} of retries){
      if(['SEND','RETRY'].includes(op)) assert.match(sql,/CH-42.*USD 40\nIdempotency-Key: RF-42/)
      assert.ok([0,40].includes(p.refunded))
      assert.equal(Object.keys(refunds).length,p.refunded/40)
      if(p.reconciled) assert.deepEqual([p.refunded,p.confirmed],[p.captured,'RFND-1'])
    }
    assert.equal(retries.at(-1).op,'REPLAY')
    assert.deepEqual(retries.at(-1).state.refunds,{'RF-42':{id:'RFND-1',charge:'CH-42',amount:40}})
  }
})

test('different rows allow write skew at Repeatable Read but a Serializable retry rechecks coverage',()=>{
  for(const mode of ['rr','serial']){
    const frames=simulate('write-skew',mode)
    const writes=frames.filter(f=>f.op==='UPDATE')
    assert.deepEqual(writes.map(f=>f.who),['A','B'])
    const {A,B,roster}=writes[1].state
    assert.deepEqual([A.seen,B.seen,A.stage,B.stage],[2,2,false,false])
    assert.deepEqual(roster,{A:true,B:true})
    assert.equal(frames[decision(frames)].op,mode==='serial'?'40001':'COMMIT')
    assert.deepEqual(frames.at(-1).state.roster,{A:false,B:mode==='serial'})
    if(mode==='serial'){
      assert.equal(frames.find(f=>f.op==='RETRY').state.B.seen,1)
      assert.ok(frames.every(f=>Object.values(f.state.roster).some(Boolean)))
    }
  }
})

test('paired replay aligns commits, preserves all real events and ignores invalid comparison settings',()=>{
  assert.throws(()=>compareSales('unsafe','unsafe'))
  for(const compare of ['unsafe','constructor','rr']) assert.equal(readOptions('?compare='+compare).compare,undefined)
  assert.equal(readOptions('?scenario=deadlock&compare=atomic').compare,undefined)
  assert.equal(readOptions('?compare=atomic').compare,'atomic')
  const options=scenarios.overselling.options
  for(const a of options) for(const b of options) if(a!==b){
    const replay=compareSales(a,b)
    assert.equal(replay.filter(f=>f.focus).length,1)
    for(const [j,mode] of [a,b].entries()){
      const lane=replay.map(f=>f.pair[j]).filter(p=>!p.held).map(p=>p.frame)
      assert.deepEqual(lane,simulate('overselling',mode))
    }
    const commit=replay.find(f=>f.who==='A'&&f.op==='COMMIT')
    assert.ok(commit.pair.every(p=>p.frame.op==='COMMIT' && p.frame.state.stock===0))
  }
})
