/**
 * محرك PDF محلي 100% داخل الهاتف (بدون إنترنت أو مكتبات خارجية)
 * يدعم: الصور (مع تدوير وتوضيح تصوير الدفاتر)، النصوص العربية، والملاحظات، والجداول البسيطة.
 */
(function (global) {
  'use strict';

  const encoder = new TextEncoder();

  function dataUrlToUint8Array(dataUrl) {
    const comma = dataUrl.indexOf(',');
    const b64 = dataUrl.slice(comma + 1);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  function concatByteArrays(arrays) {
    let total = 0;
    for (const a of arrays) total += a.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const a of arrays) {
      out.set(a, offset);
      offset += a.length;
    }
    return out;
  }

  function strBytes(s) {
    return encoder.encode(s);
  }

  /**
   * Build a valid binary PDF 1.4 Blob from JPEG image pages.
   * Each page: { jpegBytes: Uint8Array, width: number, height: number }
   * options: { mode: 'a4' | 'landscape' | 'full' | 'auto' }
   */
  function buildPdfFromJpegPages(pages, options) {
    const opts = options || {};
    const mode = opts.mode || 'a4';
    const A4_W = 595.28;
    const A4_H = 841.89;

    const chunks = [];
    const offsets = [0]; // object 0 unused
    let pos = 0;

    function push(bytes) {
      chunks.push(bytes);
      pos += bytes.length;
    }

    function pushStr(s) {
      push(strBytes(s));
    }

    function startObj(id) {
      offsets[id] = pos;
      pushStr(id + ' 0 obj\n');
    }

    function endObj() {
      pushStr('\nendobj\n');
    }

    // PDF header with binary comment
    push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x34, 0x0A, 0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));

    // Object numbering:
    // 1 = Catalog
    // 2 = Pages
    // For each page i (0..N-1):
    //   imgId = 3 + i * 3
    //   contentId = 4 + i * 3
    //   pageId = 5 + i * 3
    const pageIds = [];
    for (let i = 0; i < pages.length; i++) {
      pageIds.push(5 + i * 3);
    }

    startObj(1);
    pushStr('<< /Type /Catalog /Pages 2 0 R >>');
    endObj();

    startObj(2);
    pushStr(`<< /Type /Pages /Kids [${pageIds.map((id) => id + ' 0 R').join(' ')}] /Count ${pages.length} >>`);
    endObj();

    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const imgId = 3 + i * 3;
      const contentId = 4 + i * 3;
      const pageId = 5 + i * 3;

      const isImgLandscape = p.width > p.height;
      let pageW = A4_W;
      let pageH = A4_H;
      let margin = 22;

      if (mode === 'landscape') {
        pageW = A4_H;
        pageH = A4_W;
        margin = 18;
      } else if (mode === 'full') {
        pageW = isImgLandscape ? A4_H : A4_W;
        pageH = isImgLandscape ? A4_W : A4_H;
        margin = 0;
      } else if (mode === 'fit') {
        const scale = Math.min(A4_H / Math.max(p.width, p.height), 1);
        pageW = Math.max(200, +(p.width * scale).toFixed(2));
        pageH = Math.max(200, +(p.height * scale).toFixed(2));
        margin = 0;
      } else {
        // 'a4' smart auto-rotate
        if (isImgLandscape && p.width / p.height > 1.15) {
          pageW = A4_H;
          pageH = A4_W;
        }
        margin = p.isTextPage ? 0 : 20;
      }

      const availW = pageW - margin * 2;
      const availH = pageH - margin * 2;
      const scale = Math.min(availW / p.width, availH / p.height);
      const drawW = +(p.width * scale).toFixed(2);
      const drawH = +(p.height * scale).toFixed(2);
      const x = +((pageW - drawW) / 2).toFixed(2);
      const y = +((pageH - drawH) / 2).toFixed(2);

      // Image XObject
      startObj(imgId);
      pushStr(
        `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.length} >>\nstream\n`
      );
      push(p.jpegBytes);
      pushStr('\nendstream');
      endObj();

      // Content stream
      const streamStr = `q\n${drawW} 0 0 ${drawH} ${x} ${y} cm\n/Im${i} Do\nQ\n`;
      const streamBytes = strBytes(streamStr);
      startObj(contentId);
      pushStr(`<< /Length ${streamBytes.length} >>\nstream\n`);
      push(streamBytes);
      pushStr('endstream');
      endObj();

      // Page object
      startObj(pageId);
      pushStr(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] ` +
        `/Resources << /XObject << /Im${i} ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`
      );
      endObj();
    }

    const totalObjs = 2 + pages.length * 3;
    const xrefOffset = pos;
    pushStr(`xref\n0 ${totalObjs + 1}\n`);
    pushStr('0000000000 65535 f \n');
    for (let id = 1; id <= totalObjs; id++) {
      const off = String(offsets[id] || 0).padStart(10, '0');
      pushStr(`${off} 00000 n \n`);
    }
    pushStr(
      `trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`
    );

    return new Blob([concatByteArrays(chunks)], { type: 'application/pdf' });
  }

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('تعذر قراءة الصورة'));
      };
      img.src = url;
    });
  }

  /**
   * Convert an image File to a JPEG page object with optional rotation & scan filter.
   * filter: 'original' | 'clear' | 'bw'
   */
  async function imageFileToJpegPage(file, options) {
    const opts = options || {};
    const rotate = ((opts.rotate || 0) % 360 + 360) % 360;
    const filter = opts.filter || 'original';
    const maxDim = opts.maxDim || 1900;
    const quality = opts.quality || 0.88;

    const img = await loadImageFromFile(file);
    let srcW = img.naturalWidth || img.width;
    let srcH = img.naturalHeight || img.height;

    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const drawW = Math.max(1, Math.round(srcW * scale));
    const drawH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    const swapped = rotate === 90 || rotate === 270;
    canvas.width = swapped ? drawH : drawW;
    canvas.height = swapped ? drawW : drawH;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotate * Math.PI) / 180);
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    if (filter === 'clear' || filter === 'bw') {
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        if (filter === 'bw') {
          let lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          // Crisp notebook scan curve (brighten paper, darken ink)
          lum = (lum - 135) * 1.65 + 150;
          lum = Math.max(0, Math.min(255, lum));
          d[i] = d[i + 1] = d[i + 2] = lum;
        } else {
          // Gentle clarity enhancement preserving color highlights
          d[i] = Math.max(0, Math.min(255, (d[i] - 128) * 1.2 + 138));
          d[i + 1] = Math.max(0, Math.min(255, (d[i + 1] - 128) * 1.2 + 138));
          d[i + 2] = Math.max(0, Math.min(255, (d[i + 2] - 128) * 1.2 + 138));
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    return {
      jpegBytes: dataUrlToUint8Array(dataUrl),
      width: canvas.width,
      height: canvas.height,
      isTextPage: false,
    };
  }

  function hasArabic(text) {
    return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text);
  }

  function wrapParagraph(ctx, text, maxWidth) {
    if (!text) return [''];
    const words = text.split(/\s+/);
    const lines = [];
    let current = '';

    for (const word of words) {
      const test = current ? current + ' ' + word : word;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current) lines.push(current);
        // Break very long single words
        if (ctx.measureText(word).width > maxWidth) {
          let part = '';
          for (const ch of word) {
            if (ctx.measureText(part + ch).width > maxWidth && part) {
              lines.push(part);
              part = ch;
            } else {
              part += ch;
            }
          }
          current = part;
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  /**
   * Render Arabic or English text into crisp high-DPI A4 JPEG pages using native browser shaping.
   */
  function textToJpegPages(text, options) {
    const opts = options || {};
    const title = (opts.title || '').trim();
    const isRtl = hasArabic(title + ' ' + text);
    const W = 1240;
    const H = 1754;
    const padX = 96;
    const padTop = 100;
    const padBottom = 100;
    const maxW = W - padX * 2;
    const lineH = 48;
    const fontFamily = '"Segoe UI", "Tahoma", "Noto Sans Arabic", Arial, sans-serif';

    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');
    mctx.font = `400 30px ${fontFamily}`;

    const rawLines = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const wrapped = [];
    for (const rl of rawLines) {
      if (!rl.trim()) {
        wrapped.push('');
      } else {
        const sub = wrapParagraph(mctx, rl, maxW);
        for (const s of sub) wrapped.push(s);
      }
    }
    if (!wrapped.length) wrapped.push('');

    const pagesLines = [];
    let idx = 0;
    let firstPage = true;
    while (idx < wrapped.length) {
      const topUsed = firstPage && title ? 120 : 20;
      const cap = Math.max(1, Math.floor((H - padTop - padBottom - topUsed) / lineH));
      pagesLines.push(wrapped.slice(idx, idx + cap));
      idx += cap;
      firstPage = false;
    }

    const totalPages = pagesLines.length;
    const jpegPages = [];

    for (let p = 0; p < totalPages; p++) {
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);

      // Soft top accent bar
      ctx.fillStyle = '#ea580c';
      ctx.fillRect(0, 0, W, 10);

      ctx.direction = isRtl ? 'rtl' : 'ltr';
      ctx.textAlign = isRtl ? 'right' : 'left';
      ctx.textBaseline = 'top';
      const anchorX = isRtl ? W - padX : padX;

      let y = padTop;
      if (p === 0 && title) {
        ctx.fillStyle = '#0f172a';
        ctx.font = `700 44px ${fontFamily}`;
        ctx.fillText(title, anchorX, y);
        y += 72;
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(padX, y);
        ctx.lineTo(W - padX, y);
        ctx.stroke();
        y += 38;
      }

      ctx.fillStyle = '#1e293b';
      ctx.font = `400 30px ${fontFamily}`;
      for (const ln of pagesLines[p]) {
        if (ln) ctx.fillText(ln, anchorX, y);
        y += lineH;
      }

      // Friendly footer page number
      ctx.fillStyle = '#94a3b8';
      ctx.font = `500 22px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.direction = 'rtl';
      ctx.fillText(`صفحة ${p + 1} من ${totalPages}`, W / 2, H - 62);

      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      jpegPages.push({
        jpegBytes: dataUrlToUint8Array(dataUrl),
        width: W,
        height: H,
        isTextPage: true,
      });
    }

    return jpegPages;
  }

  /**
   * Read a text or CSV file into a clean string (supports UTF-8 & Windows-1256 Arabic).
   */
  async function readTextFileSmart(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    try {
      const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return utf8.replace(/^\uFEFF/, '');
    } catch (_) {
      try {
        return new TextDecoder('windows-1256').decode(bytes);
      } catch (__) {
        return new TextDecoder('latin1').decode(bytes);
      }
    }
  }

  global.DaftarPDF = {
    buildPdfFromJpegPages,
    imageFileToJpegPage,
    textToJpegPages,
    readTextFileSmart,
    hasArabic,
  };
})(window);
