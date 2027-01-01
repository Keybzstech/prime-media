import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatArticlePhoto, securePhotoSource, photoLicenseLink } from '../src/lib/photoPresentation.mjs'
import { summarizeRoutinePublishing } from '../src/admin/PrimeRoutinePublishing.mjs'
import { summaryRepeatsBody } from '../src/lib/publicArticleContent.mjs'

test('long archival photo caption remains available, with compact credit and known date', () => {
  const caption = 'Illustrative photograph: A meeting of military and civil representatives during an official ceremony. The photograph shows the participants in conversation during a diplomatic visit on June 9, 2015. Photo: D. Myles Cullen. Photo: D. Myles Cullen'
  const result = formatArticlePhoto({imageCaption:caption,imageCredit:'D. Myles Cullen',imageLicense:'CC BY 2.0', imageSource:'https://commons.wikimedia.org/wiki/File:photo.jpg'})
  assert.equal(result.label,'Illustrative photo')
  assert.equal(result.date,'June 9, 2015')
  assert.equal(result.credit,'D. Myles Cullen')
  assert.ok(result.summary.endsWith('…'))
  assert.ok(result.full.includes('June 9, 2015'))
  assert.ok(!result.full.includes('Photo: D. Myles Cullen'))
  assert.equal(result.expandable,true)
  assert.equal(result.licenseUrl,'https://creativecommons.org/licenses/by/2.0/')
  assert.equal(result.sourceUrl,'https://commons.wikimedia.org/wiki/File:photo.jpg')
})
test('caption preserves different photographers and does not assume photo context', () => {
  const result=formatArticlePhoto({imageCaption:'Meeting on June 9, 2015. Photo: Another creator',imageCredit:'D. Myles Cullen'})
  assert.equal(result.label,'')
  assert.equal(result.date,'')
  assert.ok(result.full.includes('Another creator'))
  assert.equal(securePhotoSource('javascript:alert(1)'),'')
  assert.equal(securePhotoSource('https://user:pass@host.example/photo.jpg'),'')
  assert.equal(photoLicenseLink('Unknown licence'),'')
})
const now=Date.parse('2026-12-21T04:45:00Z')
const settings={publishing_mode:'automatic',editorial_auto_enabled:true,editorial_interval_minutes:5}
const run={run_type:'editorial_preparation',status:'partial',created_at:'2026-12-21T04:44:00Z',error_count:0,details:{research_held:2,publication_scheduled:0,local_jobs_pending:0,article_drafts_saved:0}}
test('verified publications appear separately from evidence holds and other run types',()=>{
  const result=summarizeRoutinePublishing({settings,runs:[{run_type:'rss_fetch',status:'failed'},run],checkedAt:'2026-12-21T04:44:50Z',articles:[{id:'draft',article_status:'draft',workflow_status:'scheduled',scheduled_at:'2026-12-21T04:40:00Z'},{id:'published',article_status:'published',published_at:'2026-12-21T04:39:00Z'}],now})
  assert.equal(result.status,'Waiting for sufficient evidence')
  assert.equal(result.published,1); assert.equal(result.scheduled,1)
  assert.equal(result.overdue,1); assert.equal(result.latest.id,'published')
  assert.equal(result.errors,0); assert.equal(result.researched,null)
})
test('missing records, errors, paused and stale scheduler are distinct',()=>{
  assert.equal(summarizeRoutinePublishing({settings,runs:[],articles:[],now}).published,null)
  assert.equal(summarizeRoutinePublishing({settings,runs:[run],articles:[],publicationError:'Access denied',checkedAt:'yes',now}).published,null)
  assert.equal(summarizeRoutinePublishing({settings,runs:[{...run,error_count:1}],now}).status,'Attention needed')
  assert.equal(summarizeRoutinePublishing({settings:{...settings,editorial_auto_enabled:false},runs:[run],now}).status,'Paused')
  assert.equal(summarizeRoutinePublishing({settings,runs:[run],now:now+60*60000}).status,'Run overdue')
  assert.equal(summarizeRoutinePublishing({settings,runs:[run],logError:'Denied',now}).status,'Run history unavailable')
})
test('repeated excerpt is hidden but unique deck and provenance remain intact',()=>{
  const body='<p><em>AI-assisted report based on publisher reporting; not independently verified.</em></p><p>The government announced a decision following a lengthy discussion with members of the public on Monday.</p><p>Other developments followed.</p>'
  assert.equal(summaryRepeatsBody(body,'The government announced a decision following a lengthy discussion with mem'),true)
  assert.equal(summaryRepeatsBody(body,'The government announced a decision following a lengthy discussion with members of the public on Monday.'),true)
  assert.equal(summaryRepeatsBody(body,'What the announcement means for readers'),false)
  assert.equal(summaryRepeatsBody(body,'AI-assisted report based on publisher reporting; not independently verified.'),false)
})
