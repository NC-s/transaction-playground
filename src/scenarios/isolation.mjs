import {journal} from '../engine/events.mjs'

// Both sessions start before the sale. B establishes its snapshot by reading
// first, then reads again after A commits and attempts a conditional UPDATE.
export function isolation(policy) {
  const {s,events,emit}=journal()
  const level={rc:'READ COMMITTED',rr:'REPEATABLE READ',serial:'SERIALIZABLE'}[policy]
  const read='SELECT qty, version FROM stock WHERE lot = 7;'
  const sql='UPDATE stock SET qty = qty - 1, version = version + 1\nWHERE lot = 7 AND qty > 0 RETURNING qty;'
  emit('S','INIT',['Read the same row twice','兩次讀取同一列'],['B will read once before A commits and once afterwards. Both transactions use '+level+'.','B 在 A 提交前後各讀一次。兩筆交易均採用 '+level+'。'],read)
  s.B.status='readStock'
  s.B.seen={qty:1,v:0}
  emit('B','SELECT',['Establish a snapshot','建立快照'],['B sees one ticket at version 0. B has not locked the row.','B 在版本 0 看見一張餘票，沒有鎖定該列。'],'BEGIN ISOLATION LEVEL '+level+';\n'+read)
  s.A.status='pending'
  s.A.stage=0
  s.owner='A'
  emit('A','UPDATE',['A takes the last ticket','A 扣減最後一張票'],['A can update this row while B’s read transaction is still open.','B 的讀取交易仍未結束，A 依然可以更新這筆資料。'],'BEGIN ISOLATION LEVEL '+level+';\n'+sql)
  s.A.status='done'
  s.A.stage=null
  s.owner=null
  s.stock=0
  s.v++
  s.A.receipt=s.receipts[s.A.key]='R-101'
  emit('A','COMMIT',['Publish the sale','提交交易'],['Committed inventory is now zero. Does B see the update?','已提交的餘票為零，B 能否看見更新？'],"INSERT INTO receipts VALUES ('R-101', 'REQ-01', 7);\nCOMMIT;")
  if (policy==='rc') s.B.seen={qty:0,v:1}
  emit('B','SELECT',['Read the row again','再次讀取庫存'],policy==='rc'?
    ['The second statement takes a fresh snapshot. B sees zero tickets at version 1.','第二次查詢使用新快照。B 看到版本 1 的餘票為零。']:
    ['The snapshot still shows one ticket at version 0. Compare B’s read with the committed stock.','交易快照仍顯示版本 0 的一張餘票。比較 B 的讀值和已提交庫存。'],read,true)
  if (policy!=='rc') {
    s.B.status='failed'
    emit('B','40001',['Concurrent update rejected','並發更新被拒'],['B tries to update a row changed since its snapshot. This schedule produces a serialization failure. Retry the entire transaction.','B 嘗試更新快照後已被更改的資料列。此時發生序列化失敗，必須重試整筆交易。'],sql+'\n-- SQLSTATE 40001\nROLLBACK;')
    s.B.seen={qty:0,v:1}
    s.B.status='readStock'
    emit('B','RETRY',['Start a fresh transaction','重新開始交易'],['B now sees the sale at version 1. The old snapshot is gone.','B 以新快照看見版本 1 的交易結果。'],'BEGIN ISOLATION LEVEL '+level+';\n'+read)
  }
  s.B.status='sold'
  emit('B','ROLLBACK',['No row qualifies','沒有符合條件的資料列'],['The quantity check matches no rows. A keeps the only receipt.','餘票條件沒有命中任何資料列。只有 A 取得收據。'],sql+'\nROLLBACK;')
  return events
}
