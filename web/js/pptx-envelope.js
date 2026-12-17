/* Shared limits for the desktop editing projection, not for an intact PPTX archive. */
(function (root, factory) {
  'use strict';
  var envelope = factory();
  if (typeof module === 'object' && module.exports) module.exports = envelope;
  else root.XynxPptxEnvelope = envelope;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  var PROJECT_LIMIT = 128 * 1024 * 1024;
  var SINGLE_IMAGE_LIMIT = 14 * 1024 * 1024;
  var OFFICE_IMAGE = /\.(?:png|jpe?g|gif|bmp|svg|webp|tiff?)$/i;
  var ERROR = '편집 작업공간의 128MiB 저장 한도를 넘습니다. 이전 저장본은 그대로입니다. 이미지가 작은 편집 사본을 사용하거나 원본을 PowerPoint에서 편집해 주세요.';
  function projectionError(message) {
    return Object.assign(new Error(message || ERROR), {status:413, code:'PPTX_PROJECT_CAPACITY'});
  }
  function checkImages(zip) {
    var bytes=0;
    Object.keys(zip.files).forEach(function (path) {
      var file=zip.files[path];
      if (file.dir || path.indexOf('ppt/media/')!==0 || !OFFICE_IMAGE.test(path)) return;
      var size=file._data && file._data.uncompressedSize;
      if (!Number.isSafeInteger(size) || size<0) throw projectionError('PPTX 내부 이미지 크기를 확인할 수 없어 편집을 중단했습니다. 원본은 그대로입니다.');
      if (size>SINGLE_IMAGE_LIMIT) throw projectionError('PPTX 내부에 14MiB보다 큰 개별 이미지가 있어 이 편집기에서 열지 않았습니다. 원본은 그대로입니다.');
      // The PPTX archive can stay compact while the editable model stores Base64 data URLs.
      // This lower bound excludes slide metadata; exact JSON size is checked before commit.
      bytes+=4*Math.ceil(size/3);
      if (bytes>=PROJECT_LIMIT) throw projectionError();
    });
    return bytes;
  }
  function checkJson(text, overhead) {
    var max=PROJECT_LIMIT-(overhead||0), possible=text.length;
    if (possible>max) throw projectionError();
    if (possible*3<=max) return;
    // Avoid making a second, potentially huge UTF-8 buffer just to get its length.
    var total=possible;
    for (var i=0; i<possible; i++) {
      var value=text.charCodeAt(i);
      if (value>=0xd800 && value<=0xdbff && i+1<possible && (text.charCodeAt(i+1)&0xfc00)===0xdc00) { i++; total+=2; }
      else if (value>=0x800) total+=2;
      else if (value>=0x80) total++;
      if (total>max) throw projectionError();
    }
  }
  return {LIMIT:PROJECT_LIMIT,IMAGE_LIMIT:SINGLE_IMAGE_LIMIT,checkImages:checkImages,checkJson:checkJson,projectionError:projectionError};
});
