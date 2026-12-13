const vscode = require('vscode');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { compile } = require('./compiler');

function activate(context) {
  const output = vscode.window.createOutputChannel('Tectonic');
  const previews = new Map();
  const config = uri => vscode.workspace.getConfiguration('tectonicPreview', uri);
  const isTex = doc => doc.uri.scheme === 'file' && /\.tex$/i.test(doc.fileName);

  async function rootFor(doc, visited = new Set()) {
    if (visited.has(doc.uri.fsPath)) throw new Error('Circular % !TeX root directive.');
    visited.add(doc.uri.fsPath);
    const configured = config(doc.uri).get('rootFile', '');
    if (configured) {
      const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
      return vscode.Uri.file(path.resolve(folder?.uri.fsPath || path.dirname(doc.fileName), configured));
    }
    const match = doc.getText().match(/^\s*%\s*!TeX\s+root\s*=\s*(.+?)\s*$/im);
    if (!match) return doc.uri;
    const target = path.resolve(path.dirname(doc.fileName), match[1]);
    return rootFor(await vscode.workspace.openTextDocument(target), visited);
  }

  async function open() {
    try {
      if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before running Tectonic.');
      const doc = vscode.window.activeTextEditor?.document;
      if (!doc || !isTex(doc)) throw new Error('Open a saved .tex file first.');
      const root = await rootFor(doc);
      const key = root.toString();
      const existing = previews.get(key);
      if (existing) { existing.panel.reveal(vscode.ViewColumn.Beside, true); existing.schedule(0); return; }
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tectonic-preview-'));
      const panel = vscode.window.createWebviewPanel('tectonicPreview', `Preview: ${path.basename(root.fsPath)}`, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, {
        enableScripts: true, retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media'), vscode.Uri.joinPath(context.extensionUri, 'node_modules', 'pdfjs-dist')]
      });
      let timer, running, building = false, disposed = false, pending = false, revision = 0, latestPdf;
      function send(message) { if (!disposed) void panel.webview.postMessage(message); }
      async function build() {
        if (disposed) return;
        if (building) { pending = true; return; }
        building = true;
        pending = false;
        const version = revision;
        const settings = config(root);
        send({ type: 'status', text: 'Compiling…' });
        output.appendLine(`\nCompiling ${root.fsPath}`);
        try {
          const document = await vscode.workspace.openTextDocument(root);
          if (disposed) return;
          running = compile({ executable: settings.get('executable', 'tectonic'), cwd: path.dirname(root.fsPath), outdir: dir,
            source: document.getText(), timeoutMs: settings.get('timeoutSeconds', 120) * 1000, onOutput: text => output.append(text) });
          await running.done;
          if (!disposed && version === revision) {
            latestPdf = (await fs.readFile(path.join(dir, 'texput.pdf'))).toString('base64');
            send({ type: 'pdf', data: latestPdf });
          }
        } catch (error) {
          const message = error.code === 'ENOENT' ? 'Tectonic was not found. Install it or set tectonicPreview.executable to its full path.' : error.message;
          output.appendLine(message);
          if (version === revision) send({ type: 'status', text: message, error: true });
        } finally {
          running = undefined;
          building = false;
          if (disposed) await fs.rm(dir, { recursive: true, force: true });
          else if (pending) { clearTimeout(timer); timer = setTimeout(build, 0); }
        }
      }
      const state = { panel, root, schedule(delay) { revision++; clearTimeout(timer); timer = setTimeout(build, delay); } };
      previews.set(key, state);
      panel.webview.onDidReceiveMessage(message => {
        if (message.type === 'ready') { if (latestPdf) send({ type: 'pdf', data: latestPdf }); else state.schedule(0); }
        if (message.type === 'build') state.schedule(0);
        if (message.type === 'log') output.show(true);
      });
      panel.onDidDispose(() => {
        disposed = true; clearTimeout(timer); previews.delete(key);
        if (running) running.cancel();
        else void fs.rm(dir, { recursive: true, force: true });
      });
      panel.webview.html = html(panel.webview, context.extensionUri);
    } catch (error) { void vscode.window.showErrorMessage(error.message); }
  }
  context.subscriptions.push(output,
    vscode.commands.registerCommand('tectonicPreview.open', open),
    vscode.commands.registerCommand('tectonicPreview.log', () => output.show(true)),
    vscode.commands.registerCommand('tectonicPreview.build', () => { if (!previews.size) return open(); for (const p of previews.values()) p.schedule(0); }),
    vscode.workspace.onDidChangeTextDocument(event => {
      const p = previews.get(event.document.uri.toString());
      if (p && event.contentChanges.length) p.schedule(config(p.root).get('debounceMs', 700));
    }),
    vscode.workspace.onDidSaveTextDocument(doc => {
      for (const p of previews.values()) if (vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.toString() === vscode.workspace.getWorkspaceFolder(p.root)?.uri.toString()) p.schedule(0);
    }),
    { dispose() { for (const p of [...previews.values()]) p.panel.dispose(); } }
  );
}
function html(webview, extensionUri) {
  const asset = (...parts) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, ...parts)).toString();
  const nonce = crypto.randomBytes(16).toString('hex');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' ${webview.cspSource}; worker-src blob: ${webview.cspSource}; style-src ${webview.cspSource}; img-src ${webview.cspSource} data: blob:; connect-src ${webview.cspSource};">
<link rel="stylesheet" href="${asset('media', 'viewer.css')}"></head><body>
<header><button id="build">Rebuild</button><button id="out">−</button><span id="zoom">Fit width</span><button id="in">+</button><button id="fit">Fit width</button><button id="log">Build log</button><span id="status" role="status">Starting…</span></header>
<main id="pages" aria-label="PDF preview"></main>
<script nonce="${nonce}" type="module" src="${asset('media', 'viewer.mjs')}" data-pdf="${asset('node_modules', 'pdfjs-dist', 'build', 'pdf.mjs')}" data-worker="${asset('node_modules', 'pdfjs-dist', 'build', 'pdf.worker.mjs')}" data-fonts="${asset('node_modules', 'pdfjs-dist', 'standard_fonts')}/" data-cmaps="${asset('node_modules', 'pdfjs-dist', 'cmaps')}/"></script></body></html>`;
}
module.exports = { activate };
