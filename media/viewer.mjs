const vscode = acquireVsCodeApi();
const script = document.querySelector('script[data-pdf]');
const pdfjs = await import(script.dataset.pdf);
pdfjs.GlobalWorkerOptions.workerSrc = script.dataset.worker;
const pages = document.getElementById('pages');
const status = document.getElementById('status');
const saved = vscode.getState() || {};
let scale = saved.scale || 0, generation = 0, documentPdf, loading;
function setStatus(text, error = false) { status.textContent = text; status.classList.toggle('error', error); }
function remember() { vscode.setState({ scale, scroll: window.scrollY }); }
async function render() {
  if (!documentPdf) return;
  const current = ++generation;
  const pdf = documentPdf;
  const scroll = window.scrollY;
  const oldHeight = document.documentElement.scrollHeight;
  const fragment = document.createDocumentFragment();
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      if (current !== generation) return;
      const natural = page.getViewport({ scale: 1 });
      const zoom = scale || Math.max(0.2, (document.documentElement.clientWidth - 48) / natural.width);
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: Math.min(zoom * ratio, 4096 / Math.max(natural.width, natural.height)) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      canvas.style.width = `${viewport.width / ratio}px`;
      canvas.style.height = `${viewport.height / ratio}px`;
      canvas.setAttribute('aria-label', `Page ${i} of ${pdf.numPages}`);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      if (current !== generation) return;
      fragment.append(canvas);
    }
    pages.replaceChildren(fragment);
    document.getElementById('zoom').textContent = scale ? `${Math.round(scale * 100)}%` : 'Fit width';
    window.scrollTo(0, oldHeight > 0 ? scroll * document.documentElement.scrollHeight / oldHeight : scroll);
    setStatus(`${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'} · Updated ${new Date().toLocaleTimeString()}`);
    remember();
  } catch (error) { if (current === generation) setStatus(`PDF rendering failed: ${error.message}`, true); }
}
window.addEventListener('message', async ({ data }) => {
  if (data.type === 'status') { setStatus(data.text, data.error); return; }
  if (data.type !== 'pdf') return;
  const request = ++generation;
  const bytes = Uint8Array.from(atob(data.data), c => c.charCodeAt(0));
  const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, standardFontDataUrl: script.dataset.fonts, cMapUrl: script.dataset.cmaps, cMapPacked: true });
  if (loading) void loading.destroy();
  loading = task;
  try {
    const next = await task.promise;
    if (request !== generation) { await next.destroy(); return; }
    const old = documentPdf; documentPdf = next;
    await render();
    if (old) await old.destroy();
  } catch (error) { if (request === generation) setStatus(error.message, true); }
});
document.getElementById('build').onclick = () => vscode.postMessage({ type: 'build' });
document.getElementById('log').onclick = () => vscode.postMessage({ type: 'log' });
document.getElementById('in').onclick = () => { scale = Math.min(3, (scale || 1) + 0.2); void render(); };
document.getElementById('out').onclick = () => { scale = Math.max(0.2, (scale || 1) - 0.2); void render(); };
document.getElementById('fit').onclick = () => { scale = 0; void render(); };
let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (!scale) void render(); }, 150); });
window.addEventListener('scroll', remember, { passive: true });
vscode.postMessage({ type: 'ready' });
