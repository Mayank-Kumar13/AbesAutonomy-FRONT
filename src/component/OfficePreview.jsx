import { useEffect, useRef, useState } from 'react';

// Render uploaded Office content in an opaque-origin frame. Only the already
// authorised bytes cross the boundary. The frame cannot fetch remote content.
async function makeViewer(format) {
  const modules = format === 'pptx'
    ? [await import('pptx-preview/dist/pptx-preview.umd.js?raw')]
    : await Promise.all([
      import('jszip/dist/jszip.min.js?raw'),
      import('../../node_modules/docx-preview/dist/docx-preview.min.js?raw'),
    ]);
  const nonce = crypto.randomUUID();
  const script = code => '<script nonce="' + nonce + '">' + code.replace(/<\/script/gi, '<\\/script') + '</script>';
  const render = format === 'pptx'
    ? `const designWidth = 960;
       const deck = document.createElement('div');
       root.appendChild(deck);
       deck.style.width = designWidth + 'px';
       const fit = () => { deck.style.zoom = root.clientWidth / designWidth; };
       fit();
       new ResizeObserver(fit).observe(root);
       await pptxPreview.init(deck, { width: designWidth, mode: 'list' }).preview(await event.data.arrayBuffer());`
    : 'await docx.renderAsync(event.data, root, undefined, { inWrapper: true, ignoreWidth: true, renderAltChunks: false, useBase64URL: true });';
  return `<!doctype html><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; media-src data: blob:; base-uri 'none'; form-action 'none'">
    <style>
      body{background:#e6e8eb;font:16px system-ui;margin:0;transition:background .25s ease}
      main{margin:auto;max-width:${format === 'pptx' ? 'none' : '1100px'}}
      p{text-align:center}
      .docx-wrapper{padding:12px!important;transition:background .25s ease}
      .docx-wrapper section{max-width:100%;box-sizing:border-box}
      html[data-theme="dark"], html[data-theme="dark"] body{background:#0b0d12!important;color-scheme:dark}
      html[data-theme="dark"] .docx-wrapper{background:#0b0d12!important}
      html[data-theme="dark"] .docx-wrapper>section{filter:invert(.915) hue-rotate(180deg) contrast(1.06) brightness(.96)}
      html[data-theme="dark"] .docx-wrapper>section img,
      html[data-theme="dark"] .docx-wrapper>section video{filter:invert(1) hue-rotate(180deg)}
      html[data-theme="dark"] #content>div{filter:invert(.915) hue-rotate(180deg) contrast(1.05)}
      html[data-theme="warm"], html[data-theme="warm"] body{background:#100d0a!important;color-scheme:dark}
      html[data-theme="warm"] .docx-wrapper{background:#100d0a!important}
      html[data-theme="warm"] .docx-wrapper>section{filter:invert(.895) hue-rotate(180deg) sepia(.28) contrast(1.03) brightness(.95)}
      html[data-theme="warm"] .docx-wrapper>section img,
      html[data-theme="warm"] .docx-wrapper>section video{filter:invert(1) hue-rotate(180deg)}
      html[data-theme="warm"] #content>div{filter:invert(.895) hue-rotate(180deg) sepia(.26) contrast(1.03)}
    </style>
    <main id="content"></main><p id="status" role="status">Opening document…</p>
    ${modules.map(module => script(module.default)).join('')}
    ${script(`addEventListener('message', async event => {
      if (event.source !== parent) return;
      if (event.data && event.data.type === 'abes-theme') {
        document.documentElement.setAttribute('data-theme', event.data.theme || 'light');
        return;
      }
      if (!(event.data instanceof Blob)) return;
      const root = document.getElementById('content'), status = document.getElementById('status');
      try { ${render} status.remove(); }
      catch { status.textContent = 'This Office file could not be opened. It may be damaged or password protected.'; }
    });`)}`;
}

export default function OfficePreview({ blob, format, dark, theme }) {
  const activeTheme = theme || (dark ? 'dark' : 'light');
  const sentFrame = useRef(null);
  const [html, setHtml] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setFailed(false);
    setHtml('');
    makeViewer(format).then(value => { if (active) setHtml(value); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [format, blob]);
  useEffect(() => {
    if (sentFrame.current?.contentWindow) {
      sentFrame.current.contentWindow.postMessage({ type: 'abes-theme', theme: activeTheme }, '*');
    }
  }, [activeTheme]);
  if (!html) return <p role="status">{failed ? 'The Office viewer could not load. Please refresh to retry.' : 'Opening document…'}</p>;
  return <iframe title="Office document preview" sandbox="allow-scripts" srcDoc={html}
    onLoad={event => {
      const frame = event.currentTarget;
      frame.contentWindow.postMessage({ type: 'abes-theme', theme: activeTheme }, '*');
      if (sentFrame.current === frame) return;
      sentFrame.current = frame;
      frame.contentWindow.postMessage(blob, '*');
    }}
    style={{ width: '100%', height: format === 'pptx' ? '100%' : '100%', minHeight: 0, display: 'block', border: 0 }} />;
}
