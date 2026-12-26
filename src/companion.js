// Guided walkthrough, design notes and accessible keyboard help.
;(() => {
  const q = selector => document.querySelector(selector)
  const fire = selector => q(selector).click()
  const setField = (selector, value, type = 'input') => {
    const field = q(selector)
    field.value = String(value)
    field.dispatchEvent(new Event(type, { bubbles: true }))
  }
  const cn = () => document.documentElement.lang.startsWith('zh')
  const t = pair => pair[Number(cn())]
  const icons = {
    load:'M7 4H5a2 2 0 0 0-2 2v14h18V6a2 2 0 0 0-2-2h-2 M9 2h6v4H9z M12 9v7m-3-3 3 3 3-3',
    play:'M7 4 20 12 7 20Z', pause:'M8 5V19 M16 5V19',
    notes:'M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h3',
    keyboard:'M2 5h20v14H2z M6 9h.1 M10 9h.1 M14 9h.1 M18 9h.1 M6 12h.1 M10 12h.1 M14 12h.1 M18 12h.1 M8 15h8',
    close:'M6 6l12 12M6 18 18 6', left:'M15 5l-7 7 7 7', right:'M9 5l7 7-7 7',
    replay:'M4 4v6h6M4.6 9A8 8 0 1 1 5 16'
  }
  const anchor = '.intro'
  const shortcuts = [
    [' ','Space',['Play or pause','播放或暫停'],()=>fire('#play')],
    ['arrowleft','←',['Previous event','上一事件'],()=>fire('#back')],
    ['arrowright','→',['Next event','下一事件'],()=>fire('#next')],
    ['d','D',['Inspect the turning point','查看關鍵步驟'],()=>fire('#decision')]
  ]
  const question = ['How do you recover a payment after a failed sale?','交易失敗後，如何找回已扣的款項？']
  const notes = [
    [['Why it matters','實際影響'],['Inventory can show zero even when two people hold the last ticket. Check stock and committed receipts together.','即使兩人同時拿到最後一張票，餘票仍可顯示為零。要同時核對庫存和已提交的收據。']],
    [['Design decision','設計取捨'],['An atomic update checks remaining stock inside the write. A payment provider has its own ledger, so an inventory rollback needs a separate refund if the charge was captured.','原子更新在寫入時檢查餘額。支付服務有獨立帳簿，若已扣款，庫存交易回滾後還需另外退款。']],
    [['Recovery','復原流程'],['Record the charge and refund key before reserving stock. A recovery worker finds cancelled orders without a receipt or refund job. Reuse the same key on retry and reconcile against the provider’s refund ID.','預留庫存前保存扣款紀錄及退款識別碼。復原程序會找出已取消且沒有收據及退款工作的扣款。重試時沿用該識別碼，再以支付服務的退款編號核對。']],
    [['Limits','限制'],['Fixed schedules make the race repeatable. Saved records survive the simulated crash in memory. Opening a shared setup reconstructs the run from its URL. No funds move.','預設次序讓競爭情況可重現。模擬中斷時，已保存紀錄會留在記憶體。開啟分享連結會以網址設定重建模型。全程沒有真實金錢交易。']]
  ]
  function sale() {
    setField('#scenario','overselling','change')
    fire('#split')
  }
  function refund(actions=[]) {
    setField('#scenario','compensation','change')
    for(const id of actions) fire('#'+id)
  }
  const steps = [
    [['A stale read','過期的庫存讀取'],['Both buyers saw one ticket. After A commits, B still tries to use the old value. Only the guarded update checks stock again.','兩人都看見一張餘票。A 提交後，B 仍用舊值寫入。只有附帶條件的更新會再查庫存。'],()=>{sale();setField('#seek',9);return '#duel'}],
    [['Count the receipts','核對收據'],['Both sides show zero tickets. The unguarded sale issued two receipts. The atomic update issued one.','兩邊餘票都為零。沒有防護的一方發出兩張收據，原子更新只發出一張。'],()=>{sale();fire('#end');return '#duel'}],
    [['Payment already taken','已經扣款'],['A different checkout captured $40 before the stock write failed. Rolling back the sale cannot reverse that charge.','另一筆交易已扣款 40 美元，之後庫存寫入失敗。回滾交易無法撤銷這筆扣款。'],()=>{refund();setField('#seek',4);return '.deck'}],
    [['Crash before queuing','排入佇列前中斷'],['After restart, the queue is empty. The worker finds the cancelled order and queues one refund.','重啟時佇列為空。復原程序找到已扣款、已取消的訂單，建立一項退款工作。'],()=>{refund(['crash','restart','recover']);return '#recovery'}],
    [['One refund after a retry','重試後只退款一次'],['The first reply was lost. Retrying with RF-42 retrieves the same refund. After reconciliation, the net charge is $0.','首次回應遺失。以 RF-42 重試會找回同一筆退款。對帳後淨扣款為零。'],()=>{refund(['crash','restart','recover','dispatch','resend','reconcile']);return '.deck'}]
  ]
  const create = (tag, cls, parent, text) => {
    const element = document.createElement(tag)
    element.className = cls
    if (text != null) element.textContent = text
    if (parent) parent.append(element)
    return element
  }
  const bar = create('div','nc-bar')
  bar.setAttribute('data-companion','')
  q(anchor).after(bar)
  const dialog = create('dialog','nc-dialog',document.body)
  dialog.setAttribute('aria-labelledby','ncHeading')
  const head = create('div','nc-top',dialog)
  const heading = create('h2','',head)
  heading.id = 'ncHeading'
  const content = create('div','nc-body',dialog)
  const tour = create('aside','nc-transport',document.body)
  tour.hidden = true
  const progress = create('div','nc-progress',tour)
  progress.setAttribute('aria-hidden','true')
  const bars = steps.map(() => create('span','',progress))
  const caption = create('div','nc-caption',tour)
  caption.setAttribute('aria-live','polite')
  caption.setAttribute('aria-atomic','true')
  const title = create('b','',caption)
  const explanation = create('p','',caption)
  const tray = create('div','nc-player',tour)
  const labels = new Map()
  function label(button, icon, pair, show) {
    const value = t(pair)
    button.title = value
    button.setAttribute('aria-label',value)
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[icon]+'"/></svg>'
    if (show) create('span','',button,value)
    if (button.id==='engineeringNotes') create('span','nc-short',button,t(['Notes','工程筆記']))
    if (button.id==='loadSetup') create('span','nc-short',button,t(['Load setup','載入設定']))
  }
  function control(parent,id,icon,pair,handler,show=false) {
    const button = create('button','',parent)
    button.id = id
    button.type = 'button'
    button.onclick = handler
    if(pair) labels.set(button,[icon,pair,show])
    return button
  }
  const notesTitle = ['Engineering notes','工程筆記']
  const keysTitle = ['Keyboard shortcuts','鍵盤快捷鍵']
  const trigger = control(bar,'quickTour','play',['30s tour','30 秒導覽'],()=>start(0),true)
  trigger.setAttribute('aria-controls','tourPanel')
  trigger.setAttribute('aria-expanded','false')
  tour.id = 'tourPanel'
  control(bar,'engineeringNotes','notes',notesTitle,()=>showHelp(false),true)
  // Offline recipients paste only settings. Never navigate to a pasted address.
  const loadTitle = ['Load setup','載入設定']
  const fields = new Set('lang scenario strategy compare recovery retries step speed focus'.split(' '))
  const scenarios = new Set('overselling write-failure payment lost-response compensation concurrent deadlock isolation write-skew'.split(' '))
  function setupQueryFromText(value) {
    const raw = value.trim()
    if (!raw.startsWith('?') || raw.length > 2048 || raw.includes('#')) return
    const params = new URLSearchParams(raw)
    if (!params.size) return
    for (const [key, setting] of params) {
      if (!fields.has(key) || params.getAll(key).length !== 1 ||
          !/^[A-Za-z0-9_.,+-]{1,80}$/.test(setting)) return
    }
    if (params.has('scenario') && !scenarios.has(params.get('scenario'))) return
    if (params.has('lang') && !['zh-Hant','zh','en'].includes(params.get('lang'))) return
    return '?' + params
  }
  function loadSetup() {
    if (!tour.hidden) stop(false)
    heading.textContent = t(loadTitle)
    content.replaceChildren()
    const form = create('form','nc-load',content)
    const fieldLabel = create('label','',form,t(['Paste settings from Copy setup','貼上從「複製設定」取得的內容']))
    fieldLabel.htmlFor = 'setupText'
    const field = create('textarea','',form)
    field.id = 'setupText'
    field.rows = 3
    field.placeholder = '?scenario=overselling&strategy=unsafe&compare=atomic&step=9'
    field.spellcheck = false
    field.autocomplete = 'off'
    field.setAttribute('autocapitalize','off')
    field.setAttribute('aria-describedby','setupHint setupError')
    const error = create('p','nc-invalid',form)
    error.id = 'setupError'
    error.setAttribute('role','alert')
    const hint = create('p','nc-footnote',form,t([
      'This reloads the file and replaces the current run with the shared experiment.',
      '這會重新開啟檔案，以分享的實驗取代目前的流程。'
    ]))
    hint.id = 'setupHint'
    const apply = create('button','',form,t(['Load and restart','載入並重新開始']))
    apply.type = 'submit'
    field.oninput = () => {
      error.textContent = ''
      field.removeAttribute('aria-invalid')
    }
    form.onsubmit = e => {
      e.preventDefault()
      const query = setupQueryFromText(field.value)
      if (!query) {
        field.setAttribute('aria-invalid','true')
        error.textContent = t(['Use a setup beginning with ? from this demo.','請貼上這個示範產生、以 ? 開頭的設定。'])
        field.focus()
        return
      }
      location.search = query
    }
    dialog.showModal()
    field.focus()
  }
  if (location.protocol === 'file:') {
    const load = control(bar,'loadSetup','load',loadTitle,loadSetup,true)
    load.setAttribute('aria-haspopup','dialog')
  }
  control(bar,'keyHelp','keyboard',keysTitle,()=>showHelp(true),true)
  control(head,'ncClose','close',['Close','關閉'],()=>dialog.close())
  const previous = control(tray,'tourBack','left',['Previous step','上一步'],()=>move(-1))
  const pause = control(tray,'tourPause',null,null,toggle,true)
  const next = control(tray,'tourNext','right',['Next step','下一步'],()=>move(1))
  control(tray,'tourExit','close',['End tour','結束導覽'],()=>stop(true))
  const keys = [
    ...shortcuts,
    ['t','T',['Start the tour','開始導覽'],()=>start(0)],
    ['n','N',notesTitle,()=>showHelp(false)],
    ['l','L',['Copy setup','複製設定'],()=>fire('#share')],
    ['r','R',['Reset the experiment','重設實驗'],()=>fire('#reset')],
    ['?','?',keysTitle,()=>showHelp(true)]
  ]
  for (const [id,key] of [['quickTour','T'],['engineeringNotes','N'],['share','L'],['keyHelp','?']]) {
    q('#'+id).setAttribute('aria-keyshortcuts',key)
  }
  let shortcutsEnabled = true
  function showHelp(isKeys) {
    if(!tour.hidden) stop(false)
    heading.textContent = t(isKeys ? keysTitle : notesTitle)
    content.replaceChildren()
    if (isKeys) {
      const option = create('label','nc-check',content)
      const enabled = create('input','',option)
      enabled.type = 'checkbox'
      enabled.id = 'ncShortcuts'
      enabled.checked = shortcutsEnabled
      enabled.onchange = () => {shortcutsEnabled=enabled.checked}
      create('span','',option,t(['Enable shortcuts on this page','啟用本頁快捷鍵']))
      const rows = keys.concat([['','Esc',['Exit tour or close notes','結束導覽或關閉視窗']]])
      for (const [,key,name] of rows){
        const row = create('div','nc-keyline',content)
        create('span','',row,t(name))
        create('kbd','',row,key.trim())
      }
      create('p','nc-footnote',content,t(['During the tour, use Space to pause or resume and the arrow keys to move between steps. Form controls keep their own keyboard behaviour.','導覽時按空白鍵暫停或繼續，左右鍵切換步驟。操作表單時保留原有按鍵功能。']))
    } else {
      create('h3','',content,t(question))
      for (const [name,body] of notes){
        create('h4','',content,t(name))
        create('p','',content,t(body))
      }
    }
    dialog.showModal()
  }
  dialog.addEventListener('click', e => {
    if (e.target !== dialog) return
    const box = dialog.getBoundingClientRect()
    if(e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) dialog.close()
  })
  let index=0, elapsed=0, clock=0, handle=0, target=null, playing=false, done=false
  const quiet = matchMedia('(prefers-reduced-motion: reduce)')
  const duration = 30000 / steps.length
  function draw() {
    const [name,detail] = steps[index]
    title.textContent = (index+1)+' / '+steps.length+'   ·   '+t(name)
    explanation.textContent = t(detail)
    previous.disabled = index===0
    next.disabled = index===steps.length-1
    if(done) label(pause,'replay',['Replay','重播'],true)
    else if(playing) label(pause,'pause',['Pause','暫停'],true)
    else label(pause,'play',['Resume','繼續'],true)
    bars.forEach((el,n)=>el.style.setProperty('--played',n<index?1:n===index?elapsed/duration:0))
  }
  function translate() {
    labels.forEach((args,button)=>label(button,...args))
    tour.setAttribute('aria-label',t(['Guided tour','互動導覽']))
    trigger.title = t(['Load a guided example in the lab','載入示範案例並開始導覽'])
    if(!tour.hidden) {
      draw()
      requestAnimationFrame(follow)
    }
  }
  new MutationObserver(translate).observe(document.documentElement,{attributes:true,attributeFilter:['lang']})
  translate()
  function frame(now) {
    if (!playing) return
    elapsed = Math.min(duration,elapsed + Math.max(now-clock,0))
    clock = now
    if (elapsed >= duration) {
      if(index+1<steps.length) return start(index+1)
      playing=false
      done=true
      draw()
      return
    }
    if(!quiet.matches)
      bars[index].style.setProperty('--played',elapsed/duration)
    handle = requestAnimationFrame(frame)
  }
  function follow() {
    if(tour.hidden || !target) return
    const space = innerHeight - tour.getBoundingClientRect().top + 18
    document.body.style.setProperty('--tour-clearance',space+'px')
    const bounds = target.getBoundingClientRect()
    const room = Math.max(0,window.innerHeight-space)
    const offset = Math.max(16,(room-bounds.height)/2)
    window.scrollTo({top:scrollY+bounds.top-offset,behavior:'instant'})
  }
  function start(n,auto=true) {
    cancelAnimationFrame(handle)
    index=n
    done=false
    playing=auto
    elapsed=0
    target?.classList.remove('nc-highlight')
    const opening=tour.hidden
    tour.hidden=false
    trigger.setAttribute('aria-expanded','true')
    document.body.classList.add('nc-touring')
    target=q(steps[index][2]())
    target?.classList.add('nc-highlight')
    draw()
    if(opening || !tour.contains(document.activeElement) || document.activeElement.disabled)
      pause.focus({preventScroll:true})
    follow()
    clock=performance.now()
    if(playing) handle=requestAnimationFrame(frame)
  }
  function move(delta) {
    const dest=index+delta
    if(dest>=0 && dest<steps.length) start(dest,false)
  }
  function toggle() {
    if(done) return start(0)
    playing=!playing
    cancelAnimationFrame(handle)
    if(playing) {
      clock=performance.now()
      handle=requestAnimationFrame(frame)
    }
    draw()
  }
  function stop(restore) {
    cancelAnimationFrame(handle)
    playing=false
    target?.classList.remove('nc-highlight')
    target=null
    tour.hidden=true
    trigger.setAttribute('aria-expanded','false')
    document.body.classList.remove('nc-touring')
    document.body.style.removeProperty('--tour-clearance')
    if(restore) {
      const nearest = document.elementFromPoint(innerWidth/2,innerHeight/2)?.closest('section,article')
      const focus = nearest || trigger
      if(focus!==trigger && !focus.hasAttribute('tabindex')) {
        focus.setAttribute('tabindex','-1')
        focus.addEventListener('blur',()=>focus.removeAttribute('tabindex'),{once:true})
      }
      focus.focus({preventScroll:true})
    }
  }
  const resize = new ResizeObserver(()=>{ if (!tour.hidden) follow() })
  resize.observe(tour)
  window.addEventListener('resize',follow)
  document.addEventListener('visibilitychange',()=>{if(document.hidden && playing)toggle()})
  document.addEventListener('click', e=>{
    if(!tour.hidden && e.isTrusted && !tour.contains(e.target) && !e.target.closest('#en,#zh')) stop(false)
  },true)
  document.addEventListener('input', e=>{if(!tour.hidden && e.isTrusted)stop(false)},true)
  document.addEventListener('keydown', e=>{
    if(e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.isComposing || q('dialog[open]')) return
    const key=e.key.toLowerCase()
    if(!tour.hidden && key==='escape') { e.preventDefault();stop(true);return }
    if(!shortcutsEnabled || (e.shiftKey && key!=='?')) return
    if(e.target.isContentEditable || e.target.closest('input,select,textarea,[role=slider],[role=grid],[role=tab],[role=application]')) return
    if(!tour.hidden){
      if(key==='arrowright' || key==='arrowleft') { e.preventDefault();move(key==='arrowright'?1:-1) }
      else if(key===' ' && (!e.target.closest('button,a,summary') || e.target===pause)) {
        e.preventDefault()
        if(!e.repeat) toggle()
      }
      return
    }
    if((key===' ' && e.target.closest('button,a,summary')) || (key.startsWith('arrow') && e.target.closest('[tabindex="0"]'))) return
    const entry=keys.find(row=>row[0]===key)
    if(!entry) return
    e.preventDefault()
    if(!e.repeat || key.startsWith('arrow')) entry[3]()
  })
})()
