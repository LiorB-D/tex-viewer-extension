const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { compile } = require('../src/compiler');

async function fixture(t, body) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tectonic-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const executable = path.join(dir, 'fake tectonic');
  await fs.writeFile(executable, `#!${process.execPath}\n${body}`);
  await fs.chmod(executable, 0o755);
  return { executable, cwd: dir, outdir: dir, source: 'unsaved \\LaTeX{}', timeoutMs: 2000 };
}
test('passes unsaved source through stdin with safe arguments, working directory, and untrusted mode', async t => {
  const options = await fixture(t, `let source = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', x => source += x); process.stdin.on('end', () => { require('fs').writeFileSync('result.json', JSON.stringify({source, args:process.argv.slice(2), cwd:process.cwd(), safe:process.env.TECTONIC_UNTRUSTED_MODE})); console.log('compiled'); });`);
  let log = '';
  await compile({ ...options, onOutput: text => log += text }).done;
  const result = JSON.parse(await fs.readFile(path.join(options.cwd, 'result.json'), 'utf8'));
  assert.equal(result.source, options.source);
  assert.deepEqual(result.args, ['--keep-logs', '--outdir', options.outdir, '-']);
  assert.equal(result.safe, '1');
  assert.equal(await fs.realpath(result.cwd), await fs.realpath(options.cwd));
  assert.match(log, /compiled/);
});
test('reports compiler failure with stderr', async t => {
  const options = await fixture(t, `console.error('bad TeX'); process.exit(1);`);
  let log = '';
  await assert.rejects(compile({ ...options, onOutput: x => log += x }).done, /exited with 1/);
  assert.match(log, /bad TeX/);
});
test('reports a missing executable', async t => {
  const options = await fixture(t, '');
  await assert.rejects(compile({ ...options, executable: path.join(options.cwd, 'missing') }).done, { code: 'ENOENT' });
});
test('terminates timed out builds', async t => {
  const options = await fixture(t, 'setInterval(() => {}, 1000);');
  await assert.rejects(compile({ ...options, timeoutMs: 150 }).done, /timed out/);
});
test('cancels an active build', async t => {
  const options = await fixture(t, 'setInterval(() => {}, 1000);');
  const run = compile(options);
  run.cancel();
  await assert.rejects(run.done, /SIGTERM/);
});
