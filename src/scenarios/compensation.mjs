import {journal} from '../engine/events.mjs'

// A saved order reference identifies a single payment attempt in this model.
// An absent, ambiguous or mismatched charge needs separate investigation.
export function lookupCapture(intent, records) {
  const hits=records.filter(p=>p.order===intent.order)
  const hit=hits[0]
  if(intent.cancelled || intent.charge || hits.length!==1 || !hit.charge ||
     hit.currency!=='USD' || hit.captured!==intent.amount || intent.amount<=0 ||
     hit.refunded!==0) return null
  return hit.charge
}

// The service response is a fixture for this checkout attempt. The refund
// worker may only accept a matching final cancellation. A ticket, an active
// write or a prior job takes precedence over a stale cancellation message.
export function canAcceptCancellation(s,reply){
  const {intent:i,payment:p}=s
  return Boolean(s.worker==='online' && s.orderResult==='pending' &&
    reply?.outcome==='cancelled' && i?.charge && i.key && !i.cancelled &&
    reply.order===i.order && reply.charge===i.charge && reply.amount===i.amount &&
    p.order===i.order && p.charge===i.charge && p.captured===i.amount &&
    i.amount>0 && p.refunded===0 && !p.refund && !p.attempts &&
    s.owner===null && s.A.stage===null && s.stock===1 &&
    !Object.keys(s.receipts).length && !s.jobs[i.charge] && !s.refunds[i.key])
}

// A missing receipt alone is ambiguous. A terminal cancellation prevents
// recovery from picking up a payment while checkout is still in flight.
export function missingRefund(s){
  const {intent,payment,jobs,receipts,owner}=s
  return Boolean(intent?.cancelled && intent.charge && intent.charge===payment.charge &&
    intent.key && intent.amount>0 && intent.amount===payment.captured &&
    !owner && !Object.keys(receipts).length && !jobs[intent.charge])
}

// One order, one currency, one expected full refund. Match both ledgers
// against the original order before allowing the local job to close.
export function canReconcile(s){
  const {payment:p,intent,refunds,jobs}=s
  const job=jobs[intent.charge],saved=refunds[intent.key]
  return Boolean(intent.cancelled && intent.charge && intent.amount>0 &&
    job && !job.done && !job.review && intent.order===job.order &&
    intent.charge===job.charge && intent.amount===job.amount && intent.key===job.key &&
    saved && saved.id && saved.id===p.confirmed && saved.id===p.refund &&
    saved.charge===intent.charge && saved.charge===p.charge &&
    saved.amount===intent.amount && saved.amount===p.captured &&
    p.key===intent.key && p.refunded===p.captured &&
    Object.keys(refunds).length===1 && !Object.keys(s.receipts).length &&
    s.stock===1 && s.owner===null && s.A.stage===null)
}

// The provider ledger survives a local rollback. A payment has one full refund
// intent, with a stable key and payload across every delivery of that intent.
export function compensation(mode,retries=[],recovery) {
  const {s,emit,events}=journal()
  const order=s.A,provider=s.B
  const payment=s.payment={
    order:'O-42',currency:'USD',charge:null,captured:0,refunded:0,attempts:0,
    key:null,refund:null,confirmed:null,reconciled:false
  }
  // Local durable records are separate from the provider's ledger and the
  // worker's volatile copy. The worker can only resume from a saved intent.
  const intent=s.intent={order:payment.order,amount:40,key:'RF-42',charge:null,cancelled:false}
  const jobs=s.jobs={}
  const ledger=s.refunds={}
  s.worker='online'
  let task=null
  order.status='recorded'
  emit('A','INIT',['Record the order intent','登記訂單'],['Order O-42 requests one $40 ticket. The order record is durable before contacting the payment provider.','訂單 O-42 要購買一張 40 美元的票。先保存訂單，再聯絡支付服務商。'],"INSERT INTO orders (id, amount, refund_key)\nVALUES ('O-42', 40, 'RF-42');")
  payment.charge='CH-42'
  payment.captured=40
  provider.status='captured'
  order.status='paid'
  emit('B','CAPTURE',['The provider captures $40','支付服務商已扣款 40 美元'],['Charge CH-42 succeeds outside the inventory transaction. Rolling back a database write cannot undo this charge.','庫存交易以外的扣款 CH-42 已成功。回滾資料庫寫入無法撤銷這筆扣款。'],'POST /charges  •  O-42  •  USD 40\n200  CH-42')
  if(mode==='capture-gap'){
    s.worker='offline'
    order.status='unlinked'
    emit('A','PRESAVE',['Crash before saving CH-42','保存 CH-42 前當機'],
      ['The provider captured $40. Order O-42 has no charge ID yet. An active order must not be refunded or charged again.','服務商已扣款 40 美元，訂單 O-42 還沒有扣款編號。訂單仍在處理，不能自動退款或再次扣款。'],
      'orders.charge = NULL  •  provider = CH-42',true)
    s.worker='online'
    const recovered=lookupCapture(intent,[payment])
    if(!recovered)throw Error('Ambiguous charge requires review')
    order.status='located'
    emit('B','LOOKUP',['Recover by order reference','按訂單編號找回扣款'],
      ['After restart, query the provider by O-42. Only one matching USD 40 capture can resume checkout. Ambiguous results need review.','重啟後以 O-42 向服務商查詢。只在有唯一一筆相符的 40 美元扣款時繼續結帳，否則交由人手核對。'],
      'GET /charges?order=O-42\n200  CH-42  •  USD 40  •  1 match')
    intent.charge=recovered
    order.status='paid'
  }else intent.charge=payment.charge
  emit('A','SAVE',['Save the charge before reserving','訂票前保存扣款資料'],['A separate commit links CH-42 to O-42 and the refund key RF-42. These fields survive an inventory rollback or a worker restart.','以獨立交易提交扣款 CH-42、訂單 O-42 與退款識別碼 RF-42 的關聯。即使庫存回滾或工作程序重啟，資料仍會保留。'],"BEGIN;\nUPDATE orders SET charge = 'CH-42' WHERE id = 'O-42';\nCOMMIT;")
  s.owner='A'
  order.stage=0
  order.status='pending'
  emit('A','UPDATE',['Reserve the ticket locally','在本機暫存扣票'],['The inventory change is private. The charge is already visible at the provider.','庫存變更尚未提交，服務商已記錄扣款。'],'BEGIN;\nUPDATE stock SET qty = qty - 1\nWHERE lot = 7 AND qty > 0 RETURNING qty;')
  s.owner=null
  order.stage=null
  const earlier=['before-cancel','pending','sold','cancelled'].includes(recovery)
  if(earlier){
    // Inventory rolled back, but this order is still open. A different
    // checkout attempt could yet complete against the same saved charge.
    s.orderResult='pending'
    order.status='unresolved'
    emit('A','ABORT',['Roll back inventory only','只回滾庫存交易'],
      ['The stock change was undone. The saved charge remains and the order has no final outcome.',
       '庫存變更已撤銷。扣款紀錄仍在，訂單尚無最終結果。'],'ROLLBACK;')
    s.worker='offline'
    order.status='crashed'
    emit('A','INTERRUPT',['Crash before cancellation','保存取消紀錄前當機'],
      ['The worker stopped before a cancellation could be saved. An empty queue does not prove that a refund is due.',
       '工作程序在保存取消決定前中斷。即使佇列為空，也無法確定需要退款。'],
      'order = pending  •  worker = offline',true)
    if(recovery==='before-cancel')return events
    s.worker='online'
    order.status='unresolved'
    emit('A','CHECK',['Wait for the order service','等候訂單服務確認'],
      ['The restarted worker found neither a receipt nor a cancellation. Simulate the order service’s final reply. The worker cannot decide to refund on its own.',
       '重啟後找不到售票收據，亦沒有取消紀錄。請模擬訂單服務的最終回應。工作程序不能自行決定退款。'],
      'GET /orders/O-42\n200  pending  •  CH-42')
    if(recovery==='pending')return events
    if(recovery==='sold'){
      // A second checkout committed the stock change and receipt together.
      s.orderResult='sold'
      s.receipts[order.key]='R-101'
      s.stock=0
      s.v++
      order.status='ticketed'
      emit('A','SOLD',['A retry completed the sale','另一個程序已完成售票'],
        ['Receipt R-101 confirms one ticket against the existing charge. Keep the $40 payment. A late cancellation cannot reopen this order.',
         '收據 R-101 確認已沿用原有扣款售出一張票。保留 40 美元付款，遲到的取消訊息不能重新開啟訂單。'],
        'GET /orders/O-42\n200  sold  •  R-101  •  CH-42')
      return events
    }
    const reply={outcome:'cancelled',order:'O-42',charge:'CH-42',amount:40}
    if(!canAcceptCancellation(s,reply))throw Error('Cancellation requires a matching pending checkout')
    // Publish both writes in one journal snapshot, like the database commit.
    s.orderResult='cancelled'
    intent.cancelled=true
    task={...intent}
  }else{
    order.status='failed'
    intent.cancelled=true
    emit('A','ROLLBACK',['Inventory write fails','庫存寫入失敗'],['After rollback, save the cancellation in a separate transaction. The customer paid $40 and has no ticket.','訂票交易回滾後，以另一筆交易保存取消紀錄。顧客已支付 40 美元，卻沒有取得票券。'],"ROLLBACK;\nUPDATE orders SET cancelled = true\nWHERE id = 'O-42';",true)
    task={...intent}
  }
  // A stopped schedule ends at the last operator action. Jumping to the
  // end cannot fast-forward through a crash that nobody has addressed.
  if(recovery && !earlier){
    task=null
    s.worker='offline'
    order.status='crashed'
    emit('A','CRASH',['Worker crashes before saving the job','工作程序在排程前當機'],['The in-memory task is gone. The order still records CH-42 and RF-42, but the queue is empty. Restart the worker to inspect the gap.','記憶體中的工作已遺失。訂單仍保留 CH-42 和 RF-42，佇列卻是空的。請重新啟動工作程序以檢查遺漏的退款。'],'ROLLBACK ✓  →  CRASH  →  jobs = 0')
    if(recovery==='crashed')return events

    s.worker='online'
    order.status='restarted'
    emit('A','RESTART',['Restart with an empty queue','重新啟動，佇列仍為空'],['A new worker cannot find a refund job. Run recovery to check saved charges against receipts and queued jobs.','新工作程序找不到退款工作。執行復原，將已保存的扣款與收據及佇列中的工作比對。'],'worker = online  •  jobs = 0')
    if(recovery==='restarted')return events

    if(!missingRefund(s))
      throw Error('Expected a captured order without a sale or refund job')
    task={...intent}
    order.status='found'
    emit('A','SCAN',['Find the missing refund','找回遺漏的退款'],['Recovery finds a cancelled, paid order with no receipt or job. It restores the original charge, amount and key from the saved order.','復原程序找到已取消且已扣款，但沒有收據及退款工作的訂單，並從中還原原有扣款編號、金額和識別碼。'],'SELECT o.charge, o.amount, o.refund_key FROM orders o\nLEFT JOIN jobs j ON j.charge = o.charge\nLEFT JOIN receipts r ON r.order_id = o.id\nWHERE o.cancelled AND o.charge IS NOT NULL\n  AND j.charge IS NULL AND r.id IS NULL;')
  }
  jobs[task.charge] ??= {...task,done:false}
  const job=jobs[task.charge]
  payment.key=job.key
  order.status='queued'
  if(earlier){
    emit('A','AUTHORIZE',['Confirm cancellation and queue a refund','確認取消並排入退款'],
      ['The order service confirmed cancellation for O-42 and the $40 charge CH-42. The order was still pending and had no receipt. One transaction records cancellation and queues RF-42.',
       '訂單服務確認取消 O-42，扣款 CH-42 和 40 美元金額相符。訂單仍在處理中，沒有售票收據。以同一筆交易保存取消紀錄及排入退款 RF-42。'],
      `WITH approved AS (
  UPDATE orders o SET status = 'cancelled'
  FROM decisions d
  WHERE o.id = 'O-42' AND o.status = 'pending'
    AND d.order_id = o.id AND d.outcome = 'cancelled'
    AND d.charge = o.charge AND d.amount = o.amount
    AND NOT EXISTS (SELECT 1 FROM receipts WHERE order_id = o.id)
  RETURNING o.charge, o.refund_key, o.amount
)
INSERT INTO jobs (charge, key, amount)
SELECT * FROM approved;`)
  }else emit('A','QUEUE',['Queue one refund','排入一筆退款'],['A separate transaction saves one refund job for CH-42. The worker will reuse RF-42 and the same amount on every attempt.','另一筆交易為 CH-42 保存一項退款工作。每次嘗試均沿用 RF-42 和相同金額。'],"INSERT INTO jobs (charge, key, amount)\nVALUES ('CH-42', 'RF-42', 40)\nON CONFLICT (charge) DO NOTHING;")

  function deliver() {
    const {key,charge,amount:captured}=job
    payment.attempts++
    const first=payment.attempts===1
    const request='POST /refunds  •  '+charge+'  •  USD '+captured+'\nIdempotency-Key: '+key
    if(!payment.reconciled) order.status='sending'
    emit('A',first?'SEND':'RETRY',first?['Request a full refund','請求全額退款']:['Retry with RF-42','使用 RF-42 重試'],
      first?['Send the saved key, charge ID and amount. Keep the job pending until the result is verified.','送出已保存的識別碼、扣款編號及金額。在確認結果前保留工作。']:
      ['Resend the same refund request. A new key could create a second refund if the first response was lost.','重送相同退款請求。若首次回應遺失，使用新識別碼可能導致重複退款。'],request)
    if(first && mode==='refund-failed') {
      order.status='refundFailed'
      emit('B','503',['Provider unavailable','支付服務暫停'],['The provider rejects the request before moving money. Keep the job and retry after a delay.','服務商在轉帳前拒絕請求。保留工作，稍後重試。'],'503  Unavailable')
      return
    }
    const replay=Object.hasOwn(ledger,key)
    if(!replay) {
      const amount=mode==='refund-short'?30:captured
      ledger[key]={id:'RFND-1',charge,amount}
      payment.refunded+=amount
    }
    payment.refund=ledger[key].id
    provider.status=payment.refunded===captured?'refunded':'partial'
    if(first && mode==='refund-lost') {
      order.status='unknown'
      emit('B','TIMEOUT',['Refund succeeds, reply lost','退款成功，回應遺失'],['The provider has refunded $40 once. The worker has no confirmation and must keep RF-42 pending.','服務商已退回 40 美元。工作程序尚未收到確認，須保留待處理的 RF-42。'],'200  RFND-1  •  response lost')
      return
    }
    payment.confirmed=payment.refund
    if(!payment.reconciled) order.status='confirmed'
    emit('B',replay?'REPLAY':'REFUND',replay?['Return the saved refund','傳回原有退款紀錄']:['Receive the refund record','收到退款紀錄'],
      replay?['RF-42 already maps to RFND-1. The provider returns that result and moves no more money.','RF-42 已對應 RFND-1。服務商傳回原有結果，無須再次轉帳。']:
      ['The provider returns RFND-1. Verify its amount and charge ID before closing the job.','服務商傳回 RFND-1。核對金額及扣款編號後才能結案。'],'200  '+payment.refund+'  •  USD '+ledger[key].amount)
  }
  deliver()
  if(!payment.confirmed) deliver()
  if(!canReconcile(s)){
    if(mode!=='refund-short')throw Error('Refund reconciliation failed')
    order.status='manualReview'
    job.review=true
    emit('A','REVIEW',['Hold for manual review','暫停並交由人手核對'],['RFND-1 shows $30 against a $40 charge. Leave the job open for review. A new refund key could return too much.','扣款為 40 美元，RFND-1 只退回 30 美元。保留工作交由人手核對，使用新識別碼可能造成超額退款。'],"UPDATE jobs SET review = true\nWHERE charge = 'CH-42' AND NOT done;")
    return events
  }
  order.status='reconciled'
  payment.reconciled=true
  job.done=true
  job.refund=payment.confirmed
  emit('A','RECONCILE',['Close the refund job','完成退款對帳'],['CH-42 and RFND-1 match for $40. Net charge is zero, one ticket remains and no receipt was issued. Mark the order reconciled.','CH-42 與 RFND-1 金額同為 40 美元。淨扣款為零，仍有一張餘票，沒有發出收據。訂單完成對帳。'],"UPDATE jobs SET refund = 'RFND-1', done = true\nWHERE charge = 'CH-42' AND key = 'RF-42'\n  AND amount = 40 AND NOT done;")
  for(const _ of retries) deliver()
  return events
}
