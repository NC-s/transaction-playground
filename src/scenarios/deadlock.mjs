import {journal} from '../engine/events.mjs'

// Two audit transactions lock two lots. No ticket is sold in this exercise.
export function deadlock(policy) {
  const {s,emit,events}=journal()
  s.holders={7:null,8:null}
  s.cycle=false
  s.aborts=0
  for (const w of ['A','B']) Object.assign(s[w], {held:[],need:null,attempt:1})
  const lock=(w,lot)=>{
    const row=s[w],owner=s.holders[lot]
    const sql='SELECT qty FROM stock\nWHERE lot = '+lot+' FOR UPDATE;'
    if (owner && owner!==w) {
      row.need=lot
      row.status='waiting'
      s.cycle=s.holders[s[owner].need]===w
      emit(w,'WAIT',s.cycle?['A waits for B, B waits for A','兩筆交易互相等候']:['Wait for lot '+lot,'等候批次 '+lot],
        s.cycle?['Each transaction needs a row held by the other. Neither can proceed without intervention.','兩筆交易都在等候對方持有的資料列，雙方均無法前進。']:
        [owner+' holds lot '+lot+'. Waiting alone does not form a cycle.',owner+' 持有批次 '+lot+' 的鎖。單向等候沒有形成循環。'],sql,s.cycle||policy==='ordered')
      return
    }
    row.need=null
    row.status='holding'
    row.held.push(lot)
    s.holders[lot]=w
    emit(w,'LOCK',['Lock lot '+lot,'鎖定批次 '+lot],[w+' holds this row until its transaction finishes.',w+' 持有資料列的鎖直到交易結束。'],sql)
  }
  const close=(w,abort)=>{
    const row=s[w]
    row.held.forEach(l=>s.holders[l]=null)
    row.held=[]
    row.need=null
    row.status=abort?'failed':'done'
    s.cycle=false
    if (abort) s.aborts++
    emit(w,abort?'40P01':'COMMIT',abort?['Abort B and release its locks','中止 B 並釋放鎖']:['Finish the audit','完成核對'],
      abort?['B is the chosen victim in this run. PostgreSQL may abort either participant. A can now continue.','本次示範選擇中止 B。PostgreSQL 可能中止任一方，A 現可繼續。']:
      [w+' finishes checking both rows and releases both locks. No inventory was changed.',w+' 核對完兩筆庫存後釋放兩個鎖，庫存量不變。'],abort?'-- SQLSTATE 40P01\nROLLBACK;':'COMMIT;')
  }
  emit('S','INIT',['Two lots to audit','核對兩個批次'],['Each audit needs exclusive row locks on lots 7 and 8. Compare the two acquisition orders.','每次核對須取得批次 7 和 8 的資料列鎖。比較兩種取得次序。'],'-- Two independent sessions')
  for (const w of ['A','B']) {
    s[w].status='opened'
    emit(w,'BEGIN',['Start an audit','開始核對'],[w+' starts a transaction.',w+' 開始交易。'],'BEGIN;')
  }
  lock('A',7)
  lock('B',policy==='ordered'?7:8)
  lock('A',8)
  if (s.A.need) {
    lock('B',7)
    if (!s.cycle) throw Error('Expected a wait cycle')
    close('B',true)
    lock('A',8)
  }
  close('A',false)
  if (s.aborts) {
    s.B.attempt++
    s.B.status='opened'
    emit('B','RETRY',['Retry the whole audit','重新開始整筆交易'],['After a short backoff, B opens a fresh transaction and locks the rows in ascending order.','稍作等候後，B 重新開始交易，依次鎖定編號較小的資料列。'],'BEGIN;')
  }
  lock('B',7)
  lock('B',8)
  close('B',false)
  return events
}

// Releasing the victim's locks breaks the cycle before either audit finishes.
export function auditStatus(s) {
  if(s.cycle) return 'detected'
  if(!s.aborts) return 'avoided'
  if(s.A.status==='done' && s.B.status==='done') return 'recovered'
  return s.B.attempt>1?'retrying':'cycleBroken'
}
