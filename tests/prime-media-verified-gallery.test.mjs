import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {gallerySnapshot,galleryValidation} from '../src/lib/articleGallery.mjs'
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const photo=n=>gallerySnapshot({id:id(n),object_path:`test/${n}.png`,caption:'caption',alt_text:'alt',credit:'credit',licence:'CC BY 4.0',source_page:'https://example.test/photo'})
test('one to four distinct photographs, including the required main photograph',()=>{
 assert.equal(galleryValidation([],null),'')
 for(let n=1;n<=3;n++) assert.equal(galleryValidation(Array.from({length:n},(_,i)=>photo(i+2)),id(1)),'')
 for(const gallery of [[null],[photo(1)],[photo(2),photo(2)],[photo(2),photo(3),photo(4),photo(5)]])assert.notEqual(galleryValidation(gallery,id(1)),'')
 assert.notEqual(galleryValidation([photo(2)],null),'')
})
test('snapshot excludes private data and retains exact rights and caption fields',()=>{
 const p=gallerySnapshot({...photo(2),created_by:'private-user',rights_status:'verified'})
 assert.deepEqual(p,photo(2));assert.equal(p.licence_url,null)
})
test('gallery migration retains editorial hash and verifies current rights and storage for writing and public reading',()=>{
 const sql=fs.readFileSync(new URL('../supabase/migrations/20261222045456_verified_article_gallery.sql',import.meta.url),'utf8')
 assert.match(sql,/p_article\.gallery/);assert.match(sql,/rights_status='verified'/);assert.match(sql,/rights_expires_at>now\(\)/);assert.match(sql,/storage\.objects/);assert.match(sql,/pm_gallery_snapshot\(mid\) IS DISTINCT FROM item/);assert.match(sql,/pm_gallery_snapshot\(mid\)=item/);assert.match(sql,/status='published' AND is_public IS TRUE AND published_at<=now\(\)/);assert.match(sql,/OLD\.status='published' AND NEW\.gallery IS DISTINCT FROM OLD\.gallery/)
})
