/* Narrow compatibility for a real PowerPoint Save of a one-slide subset.
 * If Office normalized the surrounding XML, put only one verified text run
 * back into the original, never the whole rewritten Office slide. */
'use strict';

const DRAWING='http://schemas.openxmlformats.org/drawingml/2006/main';
const error=()=>Object.assign(new Error('PowerPoint가 문구 외의 슬라이드 구조도 변경했습니다. 이 단계에서는 한 문구만 확실하게 반영할 수 있습니다. 편집 파일은 그대로 남겨 뒀습니다.'),{status:422});

function drawingA(raw){
  return new RegExp('\\bxmlns:a\\s*=\\s*["\']'+DRAWING.replaceAll('.','\\.')+'["\']').test(raw);
}
function stripSlideNumberFields(raw){
  if(!drawingA(raw))return raw;
  return raw.replace(/<a:fld(?=\s)[^<>]*\stype\s*=\s*["']slidenum["'][^<>]*>[\s\S]*?<\/a:fld\s*>/g,'');
}
function normalize(raw,slide=false){
  if(slide&&!drawingA(raw))throw error();
  let input=raw.replace(/^\uFEFF?\s*<\?xml\s[^<>]*\?>\s*/,'').trim();
  if(slide){
    // Office adds an empty effect list and omits redundant basic paragraph
    // defaults and the 'dirty' spellcheck cache flag. Do not normalize real
    // margins, bullet styles, fills, fonts or geometry.
    input=input.replace(/<a:effectLst\s*\/>/g,'').replace(
      /<a:pPr\s+(?:indent="0"\s+marL="0"|marL="0"\s+indent="0")\s*>\s*<a:buNone\s*\/>\s*<\/a:pPr\s*>/g,''
    );
  }
  let result='',last=0; const stack=[];
  const tag=/<\/?[A-Za-z_][\w:.-]*(?:[^<>"']|"[^"]*"|'[^']*')*>/g;
  for(const m of input.matchAll(tag)){
    const between=input.slice(last,m.index);
    if(between.includes('<'))throw error();
    if(stack.at(-1)==='a:t'||between.trim())result+=between;
    last=m.index+m[0].length;
    const parsed=/^<(\/?)([\w:.-]+)([\s\S]*?)(\/?)>$/.exec(m[0]);
    const [,end,name,decl,single]=parsed;
    if(end) {
      if(decl.trim()||single||stack.pop()!==name)throw error();
      result+='</'+name+'>';
      continue;
    }
    let cursor=0;const pairs=new Map();
    for(const attr of decl.matchAll(/\s+([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)){
      if(attr.index!==cursor||pairs.has(attr[1]))throw error();
      cursor=attr.index+attr[0].length;
      const value=attr[2]??attr[3];
      if(!(slide&&name==='a:rPr'&&attr[1]==='dirty'&&value==='0'))pairs.set(attr[1],value);
    }
    if(decl.slice(cursor).trim())throw error();
    result+='<'+name+(pairs.size?' '+JSON.stringify(Array.from(pairs).sort(([a],[b])=>a<b?-1:a>b?1:0)):'')+'>';
    if(single)result+='</'+name+'>';else stack.push(name);
  }
  if(input.slice(last).trim()||stack.length)throw error();
  return result;
}
function sameLayout(a,b){
  try{return normalize(a)===normalize(b);}catch{return false;}
}
const runs=/<a:t(?=[\s>])[^<>]*>([^<]*)<\/a:t\s*>/g;
function originalWithOneText(original,mapped){
  const a=[...original.matchAll(runs)],b=[...mapped.matchAll(runs)];
  if(!a.length||a.length!==b.length)throw error();
  const changed=a.flatMap((m,i)=>m[1]!==b[i][1]?[i]:[]);
  if(changed.length!==1)throw error();
  const neutral=raw=>normalize(raw.replace(runs,(match,value)=>{
    const at=match.indexOf('>')+1;
    return match.slice(0,at)+'__XYNX_TEXT__'+match.slice(at+value.length);
  }),true);
  if(neutral(original)!==neutral(mapped))throw error();
  const i=changed[0], m=a[i], begin=m.index+m[0].indexOf('>')+1;
  return original.slice(0,begin)+b[i][1]+original.slice(begin+m[1].length);
}
module.exports={stripSlideNumberFields,sameLayout,originalWithOneText};
