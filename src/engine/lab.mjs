import {checkout} from '../scenarios/checkout.mjs'
import {concurrent} from '../scenarios/retries.mjs'
import {deadlock} from '../scenarios/deadlock.mjs'
import {isolation} from '../scenarios/isolation.mjs'

import {writeSkew} from '../scenarios/skew.mjs'
import {compensation} from '../scenarios/compensation.mjs'

const saleModes=['unsafe','lock','version','atomic']
export const scenarios = {
  overselling: {options:saleModes, kind:'race', start:'unsafe'},
  'write-failure': {options:saleModes, kind:'abort', start:'lock'},
  payment: {options:saleModes, kind:'payment', start:'atomic'},
  'lost-response': {options:saleModes, kind:'retry', start:'version'},
  compensation: {options:['refund-lost','refund-failed','refund-ok'],run:compensation},
  concurrent: {options:['match','mismatch','takeover','newkey'], run:concurrent},
  deadlock: {options:['cycle','ordered'], run:deadlock},
  isolation: {options:['rc','rr','serial'], run:isolation},
  'write-skew': {options:['rr','serial'],run:writeSkew}
}
export function readOptions(search, language='en') {
  const params = new URLSearchParams(search)
  const requested = params.get('scenario')
  const scenario = Object.hasOwn(scenarios,requested) ? requested : 'overselling'
  const config = scenarios[scenario]
  const policy = params.get('strategy')
  const mode = config.options.includes(policy) ? policy : config.start || config.options[0]
  const options={scenario,mode,zh:/^zh/i.test(params.get('lang') || language)}
  const compare=params.get('compare')
  if(scenario==='overselling' && compare!==mode && saleModes.includes(compare)) options.compare=compare
  return options
}
export function simulate(scenario,mode,retries=[]) {
  const config=scenarios[scenario]
  if(!config?.options?.includes(mode)) throw Error('Unknown scenario or strategy')
  return config.run ? config.run(mode,retries) : checkout(mode,config.kind,retries)
}
export const decision = list => {
  const i=list.findIndex(f=>f.focus)
  if(i>=0) return i
  const failure=list.findIndex(f=>f.op==='ROLLBACK')
  return failure>=0?failure:list.length-1
}
