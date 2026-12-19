import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const admin=path.join(root,'src/admin')
const panel='PrimeImportedReviewPanel.mjs'
const policy='primeImportedReviewPolicy.mjs'

test('component and policy have distinct case-folded filenames',()=>{
 const files=fs.readdirSync(admin)
 assert.ok(files.includes(panel))
 assert.ok(files.includes(policy))
 assert.notEqual(panel.toLowerCase(),policy.toLowerCase())
 assert.equal(files.filter(x=>x.toLowerCase()===panel.toLowerCase()).length,1)
 assert.equal(files.filter(x=>x.toLowerCase()===policy.toLowerCase()).length,1)
 const workflow=path.join(admin,'EditorialWorkflow.jsx')
 if(fs.existsSync(workflow)){
  const text=fs.readFileSync(workflow,'utf8')
  assert.match(text,/import PrimeImportedReview from ['"]\.\/PrimeImportedReviewPanel\.mjs['"]/)
  assert.doesNotMatch(text,/import PrimeImportedReview from ['"]\.\/PrimeImportedReview\.mjs['"]/)
 }
})

test('actual component module links to the helper and exports the default React component',async()=>{
 // Use an isolated module graph so no real browser, React render or Supabase connection is needed.
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'prime-credit-module-'))
 try{
  fs.mkdirSync(path.join(dir,'src/admin'),{recursive:true})
  fs.mkdirSync(path.join(dir,'node_modules/react'),{recursive:true})
  fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({type:'module'}))
  fs.writeFileSync(path.join(dir,'node_modules/react/package.json'),JSON.stringify({type:'module',exports:'./index.mjs'}))
  fs.writeFileSync(path.join(dir,'node_modules/react/index.mjs'),'export function createElement(){}; export function useEffect(){}; export function useState(){};')
  fs.writeFileSync(path.join(dir,'src/supabaseClient'),'export const supabase = {};')
  for(const name of [panel,policy])fs.copyFileSync(path.join(admin,name),path.join(dir,'src/admin',name))
  const mod=await import(pathToFileURL(path.join(dir,'src/admin',panel)).href)
  assert.equal(typeof mod.default,'function')
  assert.equal(mod.default.name,'PrimeImportedReview')
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
})
