import {fresh, requestKey, journal} from '../engine/events.mjs'

// A fixed READ COMMITTED schedule exposes the decision each writer makes.
export function checkout(policy,story,retries=[]){
 const {s,emit,events}=journal()
 const readSQL="SELECT qty, version FROM stock\nWHERE lot = 7"+(policy==='lock'?' FOR UPDATE':'')+";"
 function begin(w){
  s[w]=fresh(w);s[w].status='opened'
  emit(w,'BEGIN',['Open checkout','開始購票'],['No receipt exists for '+requestKey(w)+'. Start a new transaction for one ticket.',requestKey(w)+' 尚未有收據，開啟新交易購買一張票。'],"BEGIN;\nSELECT id FROM receipts WHERE req_key = '"+requestKey(w)+"';")
 }
 function wait(w,op,sql){
  if(!s.owner||s.owner===w)return false
  s[w].status='waiting'
  emit(w,op,['Wait for the row','等候資料列解鎖'],[s.owner+' holds the row lock. This statement is blocked until that transaction ends.',s.owner+' 仍持有列鎖。此語句須等候該交易結束。'],sql)
  return true
 }
 function read(w){
  if(policy==='lock'){
   if(wait(w,'WAIT',readSQL))return
   s.owner=w
  }
  s[w].seen={qty:s.stock,v:s.v};s[w].status='readStock'
  emit(w,'SELECT',policy==='lock'?['Lock and read','鎖定並讀取庫存']:['Read inventory','讀取庫存'],
   [w+' sees '+s.stock+' available at version '+s.v+'. '+(policy==='lock'?'The row stays locked until commit or rollback.':'This read takes no row lock.'),
    w+' 讀到版本 '+s.v+' 的餘票為 '+s.stock+'。'+(policy==='lock'?'提交或回滾前仍持有列鎖。':'讀取時不持有列鎖。')],readSQL)
  if(!s.stock){
   s.owner=null;s[w].status='sold'
   emit(w,'ROLLBACK',['No tickets left','已無餘票'],['The latest committed stock is zero. End this attempt without issuing a receipt.','已提交的庫存為零，結束交易，不發出收據。'],'ROLLBACK;',true)
  }
 }
 function write(w){
  const lane=s[w],seen=lane.seen
  const guard=policy==='atomic'?' AND qty > 0':policy==='version'?' AND version = '+seen.v+' AND qty > 0':''
  const sql='UPDATE stock SET qty = '+(policy==='unsafe'?seen.qty-1:'qty - 1')+', version = version + 1\nWHERE lot = 7'+guard+(policy==='atomic'?' RETURNING qty':'')+';'
  if(wait(w,'WAIT',sql))return
  if(policy==='atomic' && s.stock<1){
   lane.status='sold'
   emit(w,'ROLLBACK',['No row returned','沒有傳回資料列'],['The writer rechecks the condition. Quantity is now zero, so it cannot issue a receipt.','寫入前重新檢查條件。庫存已是零，不能發出收據。'],sql+'\nROLLBACK;',true)
   return
  }
  if(policy==='version'&&(seen.v!==s.v||s.stock<1)){
   lane.status='conflict'
   emit(w,'ROLLBACK',['Reject stale write','拒絕舊版本寫入'],['The update matched no rows. Version '+seen.v+' is now '+s.v+'. Roll back and retry with a fresh read.', '更新沒有命中任何資料列。版本已從 '+seen.v+' 變成 '+s.v+'。請回滾後重新讀取。'],sql+'\nROLLBACK;',true)
   return
  }
  s.owner=w
  lane.stage=(policy==='unsafe'?seen.qty:s.stock)-1;lane.status='pending'
  const stale=policy==='unsafe'&&seen.v!==s.v
  emit(w,'UPDATE',stale?['Overwrite from a stale read','根據舊資料覆寫']:['Stage stock change','暫存庫存變更'],
   stale?['B writes the client value 0 over the current 0. No condition guards the last ticket.','B 以客戶端計算的 0 覆蓋目前的 0。這次寫入沒有檢查是否尚有餘票。']:
   ['Only '+w+' sees the proposed stock of '+lane.stage+'. Committed inventory has not changed yet.', '只有 '+w+' 可見暫存庫存 '+lane.stage+'，已提交的庫存仍未改變。'],sql,stale)
 }
 function finish(w,fail=false,lose=false){
  const lane=s[w]
  if(lane.stage===null)return
  const id='R-'+(w==='A'?'101':'102')
  lane.status='reserved';lane.receipt='staged'
  emit(w,'INSERT',['Stage receipt','暫存收據'],['The receipt and stock update belong to one transaction. They will commit or roll back together.','收據與庫存更新屬同一筆交易，須一同提交或回滾。'],"INSERT INTO receipts (id, req_key, lot)\nVALUES ('"+id+"', '"+requestKey(w)+"', 7);")
  if (w==='A' && fail && story==='payment') {
   lane.status='declined'
   emit(w,'DECLINE',['Payment declined','付款被拒'],['A local authorisation check fails before commit. No charge was captured. Both changes remain private.','提交前的本機付款授權檢查失敗，沒有扣款。兩項變更仍未提交。'],'-- Local authorisation result = DECLINED',true)
  }
  s.owner=null
  if(fail){
   lane.status='failed';lane.stage=null;lane.receipt=null
   emit(w,'ROLLBACK',['Abort both changes','撤銷兩項變更'],['A discards both changes. B can proceed with the original quantity and version.','提交前發生模擬錯誤，收據與庫存變更均已取消。B 可以繼續。'],'ROLLBACK;',story==='abort')
   return
  }
  s.stock=lane.stage;s.v++;s.receipts[requestKey(w)]=id
  lane.stage=null;lane.status=lose?'lost':'done';lane.receipt=lose?'?':id
  const over=Object.keys(s.receipts).length>1
  emit(w,'COMMIT',lose?['Committed, reply lost','已提交，回應遺失']:over?['Two receipts for one ticket','一張票出現兩張收據']:['Publish both changes','提交兩項變更'],
   lose?['The commit succeeded, but A did not receive the reply. The receipt is durable in the model.','提交成功，但 A 沒有收到回應。模擬資料庫已保存收據。']:
   over?['Stock is zero, yet there are two receipts. Inspect B’s stale write or replay with a guard.','餘票為零，卻出現兩張收據。檢視 B 的舊值寫入，或改用其他策略重播。']:
   [w+' owns the ticket. The stock update and receipt '+id+' become visible together and the lock is released.', w+' 成功購票。庫存與收據 '+id+' 同時生效，列鎖已釋放。'],'COMMIT;',lose)
 }
 function retry(w){
  const id=s.receipts[requestKey(w)]
  if(id){
   s[w]={...fresh(w),status:'reused',receipt:id}
   emit(w,'REPLAY',['Return the existing receipt','取回原有收據'],['The key '+requestKey(w)+' already maps to '+id+'. Return it without another inventory update.',requestKey(w)+' 已對應收據 '+id+'，直接回傳，無須再扣庫存。'],"SELECT id FROM receipts WHERE req_key = '"+requestKey(w)+"';")
  }else{
   begin(w);if(policy!=='atomic')read(w)
   if(policy==='atomic'||s[w].status==='readStock'){write(w);finish(w)}
  }
 }
 emit('S','INIT',['One ticket available','僅餘一張票'],['Use Step to inspect each statement, or Play to run the scenario. Both buyers request one ticket.','兩位買家各要一張票。按「下一步」檢查個別語句，或按「播放」執行整個情境。'],"SELECT qty, version FROM stock WHERE lot = 7;")
 begin('A');begin('B')
 if(policy!=='atomic'){read('A');read('B')}
 write('A')
 if(policy!=='lock')write('B')
 finish('A',story==='abort'||story==='payment',story==='retry')
 if(policy==='lock')read('B')
 if(s.B.status!=='sold'){write('B');finish('B')}
 if(story==='retry')retry('A')
 retries.forEach(retry)
 return events
}

