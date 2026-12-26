import {journal} from '../engine/events.mjs'

// Both sessions check the same predicate and then change different rows.
export function writeSkew(mode) {
  const {s,emit,events}=journal()
  const serial=mode==='serial'
  const start='BEGIN ISOLATION LEVEL '+(serial?'SERIALIZABLE':'REPEATABLE READ')+';\n'
  const read='SELECT count(*) FROM roster WHERE on_duty;'
  s.roster={A:true,B:true}
  for(const w of ['A','B']) s[w].attempt=1
  function observe(w,retry=false) {
    const lane=s[w]
    lane.status='counted'
    lane.seen=Object.values(s.roster).filter(Boolean).length
    if(retry) lane.attempt++
    emit(w,retry?'RETRY':'SELECT',retry?['Check coverage again','重新核對值班人數']:['Count the people on duty','查詢值班人數'],
      retry?['B restarts the whole transaction. The new snapshot includes A’s departure. Only B is left.','B 重試整筆交易。新快照顯示 A 已下班，只剩 B 值班。']:
      [w+' counts two people on duty. Leaving would be safe if the other person stayed.',w+' 看到兩人值班。若另一人留下，自己便可安全下班。'],start+read)
  }
  function leave(w) {
    if(s[w].seen<=1) return
    s[w].stage=false
    s[w].status='leaving'
    emit(w,'UPDATE',['Change only row '+w,'只更新 '+w+' 的資料列'],
      [w+' stages a departure. Each person updates a different row, so neither writer waits for a row lock.',w+' 暫存下班決定。兩人更新不同的資料列，無須等候對方釋放列鎖。'],
      "UPDATE roster SET on_duty = false\nWHERE person = '"+w+"';")
  }
  function commit(w,title,body,focus=false) {
    if(s[w].stage!==null) s.roster[w]=s[w].stage
    s[w].stage=null
    s[w].status=s.roster[w]?'staying':'offDuty'
    emit(w,'COMMIT',title,body,'COMMIT;',focus)
  }
  emit('S','INIT',['Keep one person on duty','至少一人值班'],['Mira and Noah both want to leave. Each must count the people on duty before changing their own row.','Mira 和 Noah 都想下班。兩人都須先核對值班人數，再更新自己的資料列。'],'SELECT person, on_duty FROM roster;')
  observe('A')
  observe('B')
  leave('A')
  leave('B')
  commit('A',['A leaves first','A 先下班'],['A commits. The roster still shows B on duty, but B has a departure pending.','A 提交後，值班表仍顯示 B 在值班，但 B 已暫存下班決定。'])
  if(serial) {
    s.B.stage=null
    s.B.status='failed'
    emit('B','40001',['Reject the second commit','拒絕第二次提交'],['Each session read a row that the other changed. No serial order explains both decisions. PostgreSQL aborts B at commit in this run.','雙方都讀過對方修改的資料列，任何循序執行方式都無法產生這兩個決定。本次 PostgreSQL 在提交時中止 B。'],'COMMIT;\n-- SQLSTATE 40001',true)
    observe('B',true)
    leave('B')
    commit('B',['B stays on duty','B 留下值班'],['B sees only one person, skips the update and commits. Coverage is preserved.','B 只看到一人值班，略過更新並提交，確保有人值班。'])
  } else {
    commit('B',['Both leave the shift uncovered','兩人都下班，無人值班'],['B commits a different row using the original count. The two writes are individually valid, yet together they leave nobody on duty.','B 依照原有讀值提交另一列。兩筆寫入各自符合條件，合併後卻無人值班。'],true)
  }
  return events
}
