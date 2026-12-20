// Plain-text RSS normalization. Never interprets decoded markup as HTML.
const entities = Object.freeze({amp:'&',apos:"'",quot:'"',nbsp:' ',lt:'<',gt:'>',rsquo:'’',lsquo:'‘',rdquo:'”',ldquo:'“',ndash:'–',mdash:'—',hellip:'…'})
export function cleanFeedText(value, max=5000) {
  const raw=value && typeof value==='object' && !Array.isArray(value) ? value['#text'] ?? '' : value
  let s=String(raw ?? '')
  // Some RSS producers escape already-encoded entities once more.
  for(let i=0;i<2;i++) {
    s=s.replace(/&(#(?:x[0-9a-f]+|[0-9]+)|[a-z]+);/gi,(whole,token)=>{
      if(token[0]!=='#') return Object.hasOwn(entities,token.toLowerCase()) ? entities[token.toLowerCase()] : whole
      const hex=token[1].toLowerCase()==='x'
      const cp=Number.parseInt(token.slice(hex?2:1),hex?16:10)
      return Number.isInteger(cp) && cp>0 && cp<=0x10ffff && !(cp>=0xd800&&cp<=0xdfff) && !(cp<32&&![9,10,13].includes(cp)) && !(cp>=127&&cp<=159) ? String.fromCodePoint(cp) : ' '
    })
  }
  return s.replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ').replace(/<\/?[a-z][^>]*>/gi,' ').replace(/\s+/g,' ').trim().slice(0,max)
}
