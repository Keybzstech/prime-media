import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isRecoveryPath, readRecoveryLink, passwordIssue, verifyRecovery } from '../src/lib/passwordRecovery.mjs'
test('only reset route and explicit recovery credentials are accepted',()=>{
 assert.equal(isRecoveryPath('/admin/reset-password/'),true)
 assert.equal(isRecoveryPath('/admin'),false)
 assert.deepEqual(readRecoveryLink({}),{kind:'request'})
 assert.deepEqual(readRecoveryLink({search:'?type=recovery&token_hash=fixture'}),{kind:'otp',tokenHash:'fixture'})
 assert.deepEqual(readRecoveryLink({hash:'#type=recovery&access_token=a&refresh_token=b'}),{kind:'session',accessToken:'a',refreshToken:'b'})
 for(const location of [{hash:'#type=invite&access_token=a&refresh_token=b'},{hash:'#type=recovery&access_token=a'},{search:'?token_hash=a'},{search:'?error=access_denied'},{search:'?code=x'},{search:'?type=recovery&token_hash=x',hash:'#access_token=a&refresh_token=b'}]) assert.equal(readRecoveryLink(location).kind,'invalid')
})
test('password length and confirmation are checked',()=>{
 assert.ok(passwordIssue('short','short'));assert.ok(passwordIssue('longpassword123','wrong'));assert.equal(passwordIssue('longpassword123','longpassword123'),'')
})
test('recovery fails closed without a verified matching identity',async()=>{
 const user={id:'account-a',email:'fixture@example.test'}
 const auth={verifyOtp:async input=>{assert.equal(input.type,'recovery');return {data:{session:{user}}}},getUser:async()=>({data:{user}})}
 assert.deepEqual(await verifyRecovery(auth,{kind:'otp',tokenHash:'fixture'}),user)
 await assert.rejects(verifyRecovery({...auth,getUser:async()=>({data:{user:{id:'account-b',email:'other@example.test'}}})},{kind:'otp',tokenHash:'fixture'}))
 await assert.rejects(verifyRecovery({...auth,verifyOtp:async()=>({error:new Error('expired')})},{kind:'otp',tokenHash:'fixture'}))
 await assert.rejects(verifyRecovery(auth,{kind:'request'}))
})
test('recovery is routed separately from newsroom and does not persist URL sessions',()=>{
 const app=readFileSync('src/App.jsx','utf8'),client=readFileSync('src/supabaseClient.js','utf8'),page=readFileSync('src/admin/NewsroomPasswordReset.jsx','utf8')
 assert.ok(app.indexOf('? <NewsroomPasswordReset />')<app.indexOf('? <AdminDashboard />'))
 assert.match(client,/persistSession: false, autoRefreshToken: false, detectSessionInUrl: false/)
 assert.match(page,/resetPasswordForEmail/);assert.match(page,/\.auth\.updateUser\(\{ password \}\)/);assert.doesNotMatch(page,/signUp\(|\.from\('profiles'\)/)
})
