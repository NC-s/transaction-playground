import {simulate,decision} from './lab.mjs'

// Align the first write, receipt and commit. Where a strategy skips a read
// or has already finished, hold its previous snapshot and keep its own index.
export function compareSales(left,right) {
  if(left===right) throw Error('Select different strategies')
  const runs=[left,right].map(mode=>simulate('overselling',mode))
  const phases=runs.map(run=>[
    0,
    run.findIndex(f=>f.who==='A' && f.op==='UPDATE'),
    run.findIndex(f=>f.who==='A' && f.op==='INSERT'),
    run.findIndex(f=>f.who==='A' && f.op==='COMMIT'),
    run.length
  ])
  const frames=[]
  const focus=decision(runs[0])
  for(let p=0;p<phases[0].length-1;p++) {
    const lengths=phases.map(points=>points[p+1]-points[p])
    for(let i=0;i<Math.max(...lengths);i++) {
      const pair=runs.map((run,j)=>{
        const index=phases[j][p]+Math.min(i,lengths[j]-1)
        return {frame:run[index],index,last:run.length-1,held:i>=lengths[j]}
      })
      const primary=pair[0]
      frames.push({...primary.frame,focus:primary.index===focus && !primary.held,pair})
    }
  }
  return frames
}
