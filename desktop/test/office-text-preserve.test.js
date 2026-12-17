'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {originalWithOneText,sameLayout,stripSlideNumberFields}=require('../office-text-preserve');
const a='http://schemas.openxmlformats.org/drawingml/2006/main';
const p='http://schemas.openxmlformats.org/presentationml/2006/main';
const root=(part,inner)=>'<p:'+part+' xmlns:a="'+a+'" xmlns:p="'+p+'">'+inner+'</p:'+part+'>';
const original=root('sld','<p:bg><a:solidFill><a:srgbClr val="F5F7FC"/></a:solidFill></p:bg>'+
  '<p:sp><p:cNvPr id="4" name="Label"> </p:cNvPr><a:p><a:pPr indent="0" marL="0"><a:buNone/></a:pPr>'+
  '<a:r><a:rPr lang="en-US" b="1" sz="2200" dirty="0"><a:solidFill><a:srgbClr val="733ACC"/></a:solidFill></a:rPr>'+
  '<a:t>Before &amp; same</a:t></a:r><a:r><a:t> unchanged run </a:t></a:r></a:p></p:sp>');
const normalized=root('sld','<p:bg><a:solidFill><a:srgbClr val="F5F7FC"/></a:solidFill><a:effectLst/></p:bg>'+
  '<p:sp><p:cNvPr name="Label" id="4"/><a:p>'+
  '<a:r><a:rPr lang="en-US" sz="2200" b="1"><a:solidFill><a:srgbClr val="733ACC"/></a:solidFill></a:rPr>'+
  '<a:t>After &amp; same</a:t></a:r><a:r><a:t> unchanged run </a:t></a:r></a:p></p:sp>');

test('Office compatibility splices the sole changed run, retaining exact original formatting markup',()=>{
  assert.equal(originalWithOneText(original,normalized),original.replace('Before &amp;','After &amp;'));
});
test('compatibility rejects substantive formatting, geometry and second text changes',()=>{
  for(const edited of [normalized.replace('sz="2200"','sz="2400"'),
    normalized.replace('id="4"','id="8"'),normalized.replace(' unchanged run ',' new run '),
    normalized.replace('Before &amp;','After &amp;').replace('Label','changed shape'),
    normalized.replace('val="733ACC"','val="AAAAAA"'),
    normalized.replace(' unchanged run ','unchanged run')]){
    assert.throws(()=>originalWithOneText(original,edited),{status:422});
  }
});
test('actual text in user notes is not removed, only the automatic slide number field',()=>{
  const xml=root('notes', '<a:fld id="id1" type="slidenum"><a:rPr lang="en-US"/><a:t>72</a:t></a:fld>'+
    '<a:fld id="id2" type="datetime"><a:t>2026</a:t></a:fld><a:t>72</a:t>');
  assert.equal(stripSlideNumberFields(xml),root('notes','<a:fld id="id2" type="datetime"><a:t>2026</a:t></a:fld><a:t>72</a:t>'));
  const unknown=root('notes','<q:fld id="id1" type="slidenum"><a:t>72</a:t></q:fld>');
  assert.equal(stripSlideNumberFields(unknown),unknown);
});
test('layout normalization ignores XML serialization only and rejects a real property change',()=>{
  const l1=root('sldLayout','<p:cSld name="Blank"><p:spTree /></p:cSld>');
  const l2='<?xml version="1.0" encoding="UTF-8"?>\n'+root('sldLayout','<p:cSld name="Blank">\n<p:spTree></p:spTree>\n</p:cSld>');
  assert.equal(sameLayout(l1,l2),true);
  assert.equal(sameLayout(l1,l2.replace('Blank','Target')),false);
  assert.equal(sameLayout(l1,l2.replace('<p:spTree>','<!DOCTYPE pptx><p:spTree>')),false);
});
