const { spawn } = require('node:child_process');

/** Compile stdin so editing the main file never requires saving it. */
function compile({ executable, cwd, outdir, source, timeoutMs, onOutput = () => {} }) {
  const child = spawn(executable, ['--keep-logs', '--outdir', outdir, '-'], {
    cwd, env: { ...process.env, TECTONIC_UNTRUSTED_MODE: '1' }, shell: false
  });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
  child.stdout.on('data', data => onOutput(data.toString()));
  child.stderr.on('data', data => onOutput(data.toString()));
  child.stdin.on('error', () => {});
  child.stdin.end(source);
  const done = new Promise((resolve, reject) => {
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error('Compilation timed out. Increase tectonicPreview.timeoutSeconds if Tectonic is downloading packages.'));
      else if (code !== 0) reject(new Error(`Tectonic exited with ${signal || code}. See the build log for details.`));
      else resolve();
    });
  });
  return { done, cancel: () => child.kill() };
}

module.exports = { compile };
