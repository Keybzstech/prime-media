import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {articleWords,cleanProseSection,assembleProseSections,buildAttributedEvidenceBrief,mergeProseSections,privateDraftReviewNotes} from '../supabase/functions/_shared/articleAssembly.mjs'
import {groundedPersonNames,newsPhotoQueries} from '../supabase/functions/_shared/photoQueryPlan.mjs'
import {candidates,rankPhotoLeads} from '../supabase/functions/_shared/scheduledPhotoDiscovery.mjs'

test('rejects the actual Qwen failure shape and metadata-only prose',()=>{
 assert.equal(cleanProseSection('[Verification Checks:]\n1. The article accurately captures key events.\n2. The headline is concise.'),'')
 assert.equal(cleanProseSection('1. Check the date and source.'),'')
 assert.equal(cleanProseSection('News reporting starts here.\n\nVerification Notes: confirm sources.'),'News reporting starts here.')
})
test('assemble two independent sections, reject duplicated and insufficient articles',()=>{
 const section = prefix => Array.from({length:4},(_,n)=>Array.from({length:40},(_,w)=>prefix+(n*40+w)).join(' ')+'.').join('\n\n')
 const lead=section('opening'),context=section('context')
 const article=assembleProseSections(lead,context)
 assert.equal(articleWords(article),320)
 assert.equal(assembleProseSections(lead,lead),'')
 assert.equal(assembleProseSections(lead,'Short article.'),'')
 assert.equal(assembleProseSections(lead,'[Verification Checks:]\n'+context),'')
})
const story={title:'Israel PM Eisenkot Vows Not to Surrender to Violence as Netanyahu-Backed Protests Escalate',source_excerpt:'Israeli Prime Minister Gadi Eisenkot spoke about demonstrators.',research_context:'Former Prime Minister Benjamin Netanyahu appeared in an independent report. Gadi Eisenkot discussed protests in Tel Aviv.'}
test('global political image query uses exact grounded participant names and real location',()=>{
 assert.deepEqual(groundedPersonNames(story),['gadi eisenkot','benjamin netanyahu'])
 assert.deepEqual(newsPhotoQueries(story),['gadi eisenkot','israel protests','benjamin netanyahu'])
 assert.ok(!newsPhotoQueries({...story,vision_description:'Kenyan traffic police and John Smith'}).some(q=>/kenyan|smith/.test(q)))
})
test('named portrait requires licensed catalog metadata, and is labelled illustrative',()=>{
 const row={pageid:77,title:'File:Gadi Eisenkot.jpg',imageinfo:[{mime:'image/jpeg',width:1200,height:800,url:'https://upload.wikimedia.org/a.jpg',thumburl:'https://upload.wikimedia.org/th/a.jpg',descriptionurl:'https://commons.wikimedia.org/wiki/File:Gadi_Eisenkot.jpg',extmetadata:{LicenseShortName:{value:'CC BY 4.0'},LicenseUrl:{value:'https://creativecommons.org/licenses/by/4.0/'},Artist:{value:'Photographer'}}}]}
 const rows=candidates({query:{pages:[row]}},'gadi eisenkot',story)
 assert.equal(rows.length,1)
 assert.equal(rows[0].match_type,'illustrative')
 assert.equal(rows[0].usable,true)
 row.imageinfo[0].extmetadata.LicenseShortName.value='CC BY-NC 4.0'
 assert.equal(rankPhotoLeads([candidates({query:{pages:[row]}},'gadi eisenkot',story)]).length,0)
})
test('worker uses shared ranking, immediately claims pre-discovered image, and retries publication handoff',()=>{
 const worker=readFileSync(new URL('../supabase/functions/newsroom-automation-worker/index.ts',import.meta.url),'utf8')
 assert.match(worker,/rankPhotoLeads\(\[\[\.\.\.leadMap\.values\(\)\]\]\)/)
 assert.doesNotMatch(worker,/score \+= 4|members of .\*traffic police/)
 assert.match(worker,/retryQuery\.eq\('photo_discovery_attempted_at',item\.photo_discovery_attempted_at\)/)
 assert.match(worker,/report\.photo_discovery_imported > 0 && report\.publication_scheduled === 0/)
 assert.match(worker,/rights_basis: 'licensed_provider'/)
 assert.match(worker,/X-Prime-Media-Rights-Verified/)
})
test('the article sections use independent resumable job keys and strict database save',()=>{
 const draft=readFileSync(new URL('../supabase/functions/news-editorial-draft/index.ts',import.meta.url),'utf8')
 assert.match(draft,/prime_media_researched_article_v13_/ )
 assert.match(draft,/prime_media_researched_article_v13_supplement_attempt_/)
 assert.match(draft,/assembleProseSections\(\.\.\.sections\)/)
 assert.match(draft,/!proseOnly && verificationChecks\.length < 1/)
 assert.match(draft,/prime_media_validate_auto_research/)
 assert.match(draft,/newsroom_save_researched_editorial_candidate/)
})

test('deterministic source briefing avoids model token-loop and preserves sufficient attributed evidence',()=>{
 const rows=buildAttributedEvidenceBrief([{publisher:'Publisher A',text:'one '.repeat(30)},{publisher:'Publisher B',text:'two '.repeat(800)}])
 assert.equal(rows.length,2)
 assert.equal(rows[0].publisher,'Publisher A')
 assert.equal(articleWords(rows[0].text),30)
 assert.equal(rows.reduce((n,r)=>n+articleWords(r.text),0),620)
 assert.deepEqual(buildAttributedEvidenceBrief([{publisher:'A',text:'words '.repeat(1000)}]),[])
})

test('three small sections can pass 300 words but short or duplicate work cannot',()=>{
 const part=(prefix,n)=>Array.from({length:n},(_,i)=>prefix+i).join(' ')+'.'
 const first=part('lead',108),second=part('details',103),third=part('context',101)
 assert.equal(articleWords(assembleProseSections(first,second,third)),312)
 assert.equal(mergeProseSections(first,second).complete,false)
 assert.equal(assembleProseSections(first,first,third),'')
 assert.match(privateDraftReviewNotes()[0],/subject to the independent newsroom publication checks/)
})
test('automatic photo imports can run while drafting but keep manual-mode and attachment guards',()=>{
 const worker=readFileSync(new URL('../supabase/functions/newsroom-automation-worker/index.ts',import.meta.url),'utf8')
 assert.match(worker,/retryBase\.eq\('research_status','candidate_ready'\) : retryBase\.not\('rewritten_draft','is',null\)/)
 assert.match(worker,/if\(requireResearchReady\) attachmentQuery=attachmentQuery\.eq\('research_status','candidate_ready'\)/)
 assert.match(worker,/photoImportRetryBatch\(leads, discovery\.import_retry_cursor, 1\)/)
})

test('completed two-section article is saved by the strict database RPC before a third local job is requested',()=>{
 const draft=readFileSync(new URL('../supabase/functions/news-editorial-draft/index.ts',import.meta.url),'utf8')
 assert.match(draft,/if \(sections.length === 2 && lead\)/)
 assert.match(draft,/const complete = assembleProseSections\(\.\.\.sections\)/)
 assert.match(draft,/await saveAssembledCandidate\(lead, complete, true\)/)
 assert.match(draft,/if \(allowMore\) return null/)
 assert.match(draft,/db\.rpc\('newsroom_save_researched_editorial_candidate'/)
})

test('live hostname and automatic verified-media repairs preserve the independent and final media gates',()=>{
 const save=readFileSync(new URL('../supabase/migrations/20261221043519_repair_researched_draft_hostname_normalization.sql',import.meta.url),'utf8')
 const photo=readFileSync(new URL('../supabase/migrations/20261221043721_repair_automatic_verified_photo_handoff.sql',import.meta.url),'utf8')
 assert.equal((save.match(/\^www\[\.\]/g)||[]).length,7)
 assert.match(save,/private\.pm_auto_research_gate/)
 assert.match(save,/private\.pm_auto_research_draft_valid/)
 assert.match(save,/auth\.role\(\) IS DISTINCT FROM 'service_role'/)
 assert.match(photo,/private\.pm_verified_media_metadata_ok\(q.id,m.id\)/)
 assert.match(photo,/m\.id=q\.selected_media_id AND m\.created_via='automation'/)
 assert.match(photo,/m\.rights_status='verified'/)
 assert.match(photo,/m\.width BETWEEN 800 AND 1920 AND m\.height BETWEEN 400 AND 1920/)
 assert.match(photo,/storage\.objects/)
 assert.match(photo,/private\.pm_auto_research_draft_valid/)
})
