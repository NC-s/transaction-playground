import {journal} from '../engine/events.mjs'

// A and B are concurrent connections from the same account. The ledger is
// unique on (account, key) and stores the canonical payload with its receipt.
export function concurrent(policy) {
  const {s,emit,events} = journal()
  s.A.payload='Standard'
  s.B.payload=policy==='mismatch'?'Student':'Standard'
  if (policy!=='newkey') s.B.key=s.A.key
  s.claims={}
  const claim = w => {
    const {key,payload}=s[w]
    const sql="INSERT INTO requests (account, key, fare)\nVALUES (42, '"+key+"', '"+payload+"')\nON CONFLICT DO NOTHING RETURNING key;"
    const owner=s.claims[key]
    if (owner && owner!==w) {
      s[w].status='waiting'
      emit(w,'WAIT',['Same key in flight','相同請求正在處理'],['A has an uncommitted row for this account and key. B waits on the unique constraint.','A 對此帳戶和識別碼的寫入尚未提交，唯一限制令 B 等候。'],sql)
      return
    }
    if (s.receipts[key]) {
      s[w].status='checking'
      emit(w,'CONFLICT',['The key already exists','識別碼已存在'],['A committed. B’s pending insert returns no row. A new statement can now fetch the saved payload.','A 已提交，B 等候中的新增操作沒有傳回資料列。下一句查詢可以讀到已儲存的內容。'],sql)
      const saved=s.receipts[key]
      const same=payload===saved.payload
      s[w].status=same?'reused':'rejected'
      s[w].receipt=same?saved.id:null
      emit(w,same?'REPLAY':'409',same?['Reuse the original receipt','沿用原有收據']:['Reject the changed fare','拒絕不同票種'],
        same?['The account, key and fare match. B returns the same receipt without taking another ticket.','帳戶、識別碼及票種相符。B 沿用原有收據，不再扣減庫存。']:
        ['One key now names two different fares. The API rejects this request with 409 and keeps the original order.','同一識別碼出現兩種票種。API 回傳 409 並保留原訂單。'],
        "SELECT fare, receipt FROM requests\nWHERE account = 42 AND key = '"+key+"';\n"+(same?'COMMIT;':'ROLLBACK;'),true)
      return
    }
    s.claims[key]=w
    s[w].status='claimed'
    emit(w,'INSERT',['Claim a request key','登記請求識別碼'],[w+' reserves '+key+' for the '+payload+' fare. The key and ticket must commit together.',w+' 為 '+payload+' 票種登記 '+key+'，識別碼與扣票操作須一併提交。'],sql)
  }
  const update=w=>{
    const sql='UPDATE stock SET qty = qty - 1, version = version + 1\nWHERE lot = 7 AND qty > 0 RETURNING qty;'
    if (s.owner && s.owner!==w) {
      s[w].status='waiting'
      emit(w,'WAIT',['Wait for stock','等候庫存解鎖'],['B has a new key. It competes for inventory independently of A.','B 使用另一識別碼，須獨立競爭庫存。'],sql)
      return
    }
    if (s.stock===0) {
      s[w].status='sold'
      delete s.claims[s[w].key]
      emit(w,'ROLLBACK',['New request, no stock','新請求，沒有餘票'],['The same customer can place another order with a new key. This one fails because stock is zero.','同一顧客可用新識別碼再次下單。這次因餘票為零而失敗。'],sql+'\nROLLBACK;',true)
      return
    }
    s[w].status='pending'
    s[w].stage=s.stock-1
    s.owner=w
    emit(w,'UPDATE',['Reserve one ticket','暫存一張票'],['Only the key owner can reserve this ticket for the request. The update is still private.','只有取得該識別碼的交易可以為此請求扣票，更新尚未提交。'],sql)
  }
  const finish=(w,abort)=>{
    const {key,payload,stage}=s[w]
    s[w].stage=null
    s.owner=null
    delete s.claims[key]
    if (abort) {
      s[w].status='failed'
      emit(w,'ROLLBACK',['Release the key and stock','釋放識別碼和庫存'],['The first attempt aborts. B’s blocked insert can now claim the same key and process the order.','首次嘗試失敗。B 的寫入恢復執行，可取得相同識別碼並處理訂單。'],'ROLLBACK;',true)
      return
    }
    const id=w==='A'?'R-101':'R-102'
    s.stock=stage
    s.v++
    s.receipts[key]={id,payload}
    s[w].receipt=id
    s[w].status='done'
    emit(w,'COMMIT',['Commit the receipt','提交收據'],['The receipt and stock change become visible together. The key now identifies the saved result.','收據與庫存同時生效。此識別碼現已對應這份結果。'],
      "UPDATE requests SET receipt = '"+id+"'\nWHERE account = 42 AND key = '"+key+"';\nCOMMIT;")
  }
  emit('S','INIT',['One account, two requests','一個帳戶，兩個請求'],['Watch two connections compete for the same request key or use a new key for a separate order.','比較兩條連線競爭同一識別碼，以及用新識別碼另行下單。'],'-- UNIQUE (account, key)')
  for (const w of ['A','B']) {
    s[w].status='opened'
    emit(w,'BEGIN',['Open request','開始請求'],['A client sends '+s[w].key+' for account 42.','客戶端為帳戶 42 發送 '+s[w].key+'。'],'BEGIN ISOLATION LEVEL READ COMMITTED;')
  }
  claim('A')
  update('A')
  claim('B')
  if (s.B.status==='claimed') update('B')
  finish('A',policy==='takeover')
  if (!s.claims[s.B.key]) claim('B')
  if (s.B.status==='claimed'||s.B.status==='waiting') update('B')
  if (s.B.stage!==null) finish('B',false)
  return events
}
