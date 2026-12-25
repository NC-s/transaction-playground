// One journal per experiment. Capture each step before any later mutation.
export const requestKey = w => 'REQ-0' + (w === 'A' ? 1 : 2)
export const fresh = w => ({
  status: 'ready', key: requestKey(w), seen: null, stage: null, receipt: null
})
export function journal() {
  const events = []
  const s = {A: fresh('A'), B: fresh('B'), stock: 1, v: 0, owner: null, receipts: {}}
  const emit = (who, op, title, body, sql, focus=false) => {
    events.push({who, op, title, body, sql, focus, state: JSON.parse(JSON.stringify(s))})
  }
  return {s, emit, events}
}
