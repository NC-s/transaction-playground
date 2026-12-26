import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {dirname,join} from 'node:path'
const dir=dirname(fileURLToPath(import.meta.url))
const read=name=>readFileSync(join(dir,name),'utf8')
// Explicit, dependency-ordered entries. Each local module imports named
// exports only. Avoid fetching modules at run time, including on file URLs.
const files=['engine/events', 'scenarios/checkout', 'scenarios/retries',
  'scenarios/deadlock', 'scenarios/isolation', 'scenarios/skew', 'scenarios/compensation',
  'engine/lab', 'engine/compare', 'ui/labels', 'ui/view']
const bundle=files.map(name=>read('src/'+name+'.mjs')
  .replace(/^import .*? from .*?$/gm,'').replace(/^export /gm,'')).join('\n')
// Bundle the saved PostgreSQL run as text. Never execute its contents.
const evidence=read('docs/postgres-17.txt').trim()
if(!evidence.startsWith('PostgreSQL 17.12 ') || evidence.split('\n').length!==22 ||
    evidence.match(/^PASS /gm)?.length!==21)throw Error('Unexpected PostgreSQL report')
const guide=read('src/companion.js').replace('__PG_OUTPUT__',()=>JSON.stringify(evidence).replaceAll('<','\\u003c'))
const html=read('src/ui/template.html')
 .replace('__STYLE__',()=>read('src/ui/theme.css')+'\n'+read('src/companion.css'))
 .replace('__BUNDLE__',()=>"(function(){\n'use strict'\n"+bundle+"\n})()\n"+guide)
if(process.argv.includes('--check')){
 if(html!==read('index.html')) throw Error('Rebuild the offline page with node build.mjs')
} else writeFileSync(join(dir,'index.html'),html)
