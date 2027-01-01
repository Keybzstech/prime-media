import test from 'node:test'
import assert from 'node:assert/strict'
import { requestStructuredJson, classifyProviderFailure } from '../supabase/functions/_shared/aiProvider.mjs'
import { resolveSupabaseConfig } from '../src/lib/supabaseConfig.mjs'
const base = { plan:[{provider:'ollama',model:'qwen2.5:3b'}], sourceInput:{}, prompt:'fixture', schemaName:'fixture', schema:{type:'object'}, maxOutputTokens:700 }
const json = data => new Response(JSON.stringify(data),{status:200})
test('a truncated direct response never reaches the editorial save; classify as bounded quality retry', async()=>{
 await assert.rejects(requestStructuredJson({...base,env:{OLLAMA_BASE_URL:'https://fixture.example'},fetchImpl:async()=>json({done_reason:'length',message:{content:'{"content":"partial"}'}})}), error=>classifyProviderFailure(error).httpStatus===422 && error.code==='AI_OUTPUT_TRUNCATED')
})
test('terminal local job token-limit failure resumes through quality retry, not generic service backoff', async()=>{
 await assert.rejects(requestStructuredJson({...base,deferLocal:true,env:{PRIME_MEDIA_LOCAL_QUEUE_ENABLED:'true',SUPABASE_URL:'https://fixture.example',SUPABASE_SERVICE_ROLE_KEY:'fixture'},fetchImpl:async url=>url.endsWith('prime_media_enqueue_local_ai_job')?json('test-job'):json([{status:'failed',error_message:'Ollama inference: Ollama output reached or exceeded the requested token limit; result rejected'}])}),error=>classifyProviderFailure(error).httpStatus===422)
})
test('network and mixed-provider failures are not misclassified as article quality failures',async()=>{
 await assert.rejects(requestStructuredJson({...base,env:{OLLAMA_BASE_URL:'https://fixture.example'},fetchImpl:async()=>{throw new Error('Network unavailable')}}),error=>classifyProviderFailure(error).httpStatus===502)
 await assert.rejects(requestStructuredJson({...base,plan:[...base.plan,{provider:'openai',model:'fixture'}],env:{OLLAMA_BASE_URL:'https://fixture.example'},fetchImpl:async()=>json({done_reason:'length'})}),error=>classifyProviderFailure(error).configurationFailure===true)
})
test('only opt-in loopback development staging may use HTTP',()=>{
 const env={VITE_SUPABASE_URL:'http://127.0.0.1:54321',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_12345678901234567890',DEV:true,VITE_LOCAL_STAGING:'true'}
 assert.equal(resolveSupabaseConfig(env).ready,true)
 for(const other of [{DEV:false},{VITE_LOCAL_STAGING:'false'},{VITE_SUPABASE_URL:'http://evil.example:54321'},{VITE_SUPABASE_URL:'http://127.0.0.1:54322'}]) assert.equal(resolveSupabaseConfig({...env,...other}).ready,false)
 assert.equal(resolveSupabaseConfig({...env,DEV:false,VITE_SUPABASE_URL:'https://fixture.example'}).ready,true)
})
