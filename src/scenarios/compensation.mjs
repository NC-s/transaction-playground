import {journal} from '../engine/events.mjs'

// The provider ledger survives a local rollback. A payment has one full refund
// intent, with a stable key and payload across every delivery of that intent.
export function compensation(mode,retries=[]) {
  const {s,emit,events}=journal()
  const order=s.A,provider=s.B
  const payment=s.payment={
    order:'O-42',charge:null,captured:0,refunded:0,attempts:0,
    key:null,refund:null,confirmed:null,reconciled:false
  }
  const ledger=s.refunds={}
  order.status='opened'
  emit('A','INIT',['Record the order intent','登記訂單'],['Order O-42 requests one $40 ticket. The order record is durable before contacting the payment provider.','訂單 O-42 要購買一張 40 美元的票。先保存訂單，再聯絡支付服務商。'],"INSERT INTO orders (id, amount) VALUES ('O-42', 40);")
  payment.charge='CH-42'
  payment.captured=40
  provider.status='captured'
  order.status='paid'
  emit('B','CAPTURE',['The provider captures $40','支付服務商已扣款 40 美元'],['Charge CH-42 succeeds outside the inventory transaction. Rolling back a database write cannot undo this charge.','庫存交易以外的扣款 CH-42 已成功。回滾資料庫寫入無法撤銷這筆扣款。'],'POST /charges  •  O-42  •  USD 40\n200  CH-42')
  s.owner='A'
  order.stage=0
  order.status='pending'
  emit('A','UPDATE',['Reserve the ticket locally','在本機暫存扣票'],['The inventory change is private. The charge is already visible at the provider.','庫存變更尚未提交，服務商已記錄扣款。'],'BEGIN;\nUPDATE stock SET qty = qty - 1\nWHERE lot = 7 AND qty > 0 RETURNING qty;')
  s.owner=null
  order.stage=null
  order.status='failed'
  emit('A','ROLLBACK',['Inventory write fails','庫存寫入失敗'],['A database error aborts the reservation. Stock returns to one and no receipt exists. The customer is still out $40.','資料庫錯誤令訂票交易中止。餘票仍為一，沒有收據，顧客卻已支付 40 美元。'],'-- Inventory transaction failed\nROLLBACK;',true)
  payment.key='RF-42'
  order.status='queued'
  emit('A','QUEUE',['Queue one refund','排入一筆退款'],['A separate transaction saves one refund job for CH-42. The worker will reuse RF-42 and the same amount on every attempt.','另一筆交易為 CH-42 保存一項退款工作。每次嘗試均沿用 RF-42 和相同金額。'],"INSERT INTO jobs (charge, key, amount)\nVALUES ('CH-42', 'RF-42', 40)\nON CONFLICT (charge) DO NOTHING;")

  function deliver() {
    const {key,charge,captured}=payment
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
      ledger[key]={id:'RFND-1',charge,amount:captured}
      payment.refunded+=captured
    }
    payment.refund=ledger[key].id
    provider.status='refunded'
    if(first && mode==='refund-lost') {
      order.status='unknown'
      emit('B','TIMEOUT',['Refund succeeds, reply lost','退款成功，回應遺失'],['The provider has refunded $40 once. The worker has no confirmation and must keep RF-42 pending.','服務商已退回 40 美元。工作程序尚未收到確認，須保留待處理的 RF-42。'],'200  RFND-1  •  response lost')
      return
    }
    payment.confirmed=payment.refund
    if(!payment.reconciled) order.status='confirmed'
    emit('B',replay?'REPLAY':'REFUND',replay?['Return the saved refund','傳回原有退款紀錄']:['Confirm the refund','確認退款'],
      replay?['RF-42 already maps to RFND-1. The provider returns that result and moves no more money.','RF-42 已對應 RFND-1。服務商傳回原有結果，無須再次轉帳。']:
      ['The provider returns refund RFND-1 for the full $40. The worker can verify it against the original charge.','服務商傳回全額退款 40 美元的紀錄 RFND-1。工作程序可與原有扣款核對。'],'200  '+payment.refund+'  •  USD '+captured)
  }
  deliver()
  if(!payment.confirmed) deliver()
  const saved=ledger[payment.key]
  if(saved.id!==payment.confirmed || saved.charge!==payment.charge || saved.amount!==payment.captured ||
    payment.refunded!==payment.captured || Object.keys(ledger).length!==1 || Object.keys(s.receipts).length || s.stock!==1)
    throw Error('Refund reconciliation failed')
  order.status='reconciled'
  payment.reconciled=true
  emit('A','RECONCILE',['Close the refund job','完成退款對帳'],['CH-42 and RFND-1 match for $40. Net charge is zero, one ticket remains and no receipt was issued. Mark the order reconciled.','CH-42 與 RFND-1 金額同為 40 美元。淨扣款為零，仍有一張餘票，沒有發出收據。訂單完成對帳。'],"UPDATE jobs SET refund = 'RFND-1', done = true\nWHERE charge = 'CH-42' AND key = 'RF-42';")
  for(const _ of retries) deliver()
  return events
}
