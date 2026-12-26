// Offline checks. The only write is an explicit, exclusive installation of a verified model.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {gunzipSync} = require('node:zlib');
const {Script} = require('node:vm');
const assets = require('./assets.json');
const root = fs.realpathSync.native(path.join(__dirname, '..'));
const model = 'studio/model.js';
const version = 'FaceMakerV0.0.1';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function local(name) {
  const file = path.resolve(root, name);
  assert(file.startsWith(root + path.sep) && fs.realpathSync.native(file) === file,
    'Expected an original local file: ' + name);
  return file;
}

function verify(entries) {
  for (const [name, expected] of Object.entries(entries)) {
    const file = local(name);
    assert.equal(fs.statSync(file).size, expected.bytes, 'Size mismatch: ' + name);
    const fd = fs.openSync(file, 'r');
    try {
      const hash = createHash('sha256');
      const chunk = Buffer.alloc(1024 * 1024);
      let n;
      while ((n = fs.readSync(fd, chunk)) > 0) hash.update(chunk.subarray(0, n));
      assert.equal(hash.digest('hex'), expected.sha256, 'SHA-256 mismatch: ' + name);
    } finally {
      fs.closeSync(fd);
    }
  }
}

function checkedModel(name, template) {
  const expected = assets.model[model];
  const file = local(name);
  assert.equal(fs.statSync(file).size, expected.bytes, 'Unexpected model size');
  const bytes = fs.readFileSync(file);
  // Each Blender save can produce a different .blend digest. Compare all other
  // bytes against the release, including the complete mesh and displacements.
  const marker = Buffer.from('window.FaceMakerModel = {"source":"');
  const start = bytes.indexOf(marker) + marker.length;
  assert(start >= marker.length && start < 256, 'Missing source digest');
  const source = bytes.subarray(start, start + 64).toString('latin1');
  assert.match(source, /^[a-f0-9]{64}$/);
  if (template) assert.equal(source, sha(fs.readFileSync(local(template))), 'Different build');
  const normalized = Buffer.from(bytes);
  normalized.write(assets.referenceTemplate, start, 64, 'ascii');
  assert.equal(sha(normalized), expected.sha256, 'Model differs from V0.0.1');
  return bytes;
}

function studio(requireModel) {
  assert.equal(fs.readFileSync(local('VERSION'), 'utf8').trim(), version);
  const html = fs.readFileSync(local('studio/index.html'), 'utf8');
  assert.equal(html.match(/<title>([^<]+)<\/title>/)?.[1], version);
  assert.equal(html.match(/<h1>(.*?)<\/h1>/)?.[1].replace(/<\/?span>/g, ''), version);
  const refs = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)]
    .map(match => match[1]);
  assert(refs.includes('model.js') && refs.includes('ui.js') && refs.includes('ui.css'));
  assert.equal(refs.length, 21);
  assert.equal(new Set(refs).size, refs.length);
  for (const file of refs) {
    assert(/^[\w.-]+\.(js|css)$/.test(file), 'Unexpected studio path: ' + file);
    const name = 'studio/' + file;
    if (name === model) continue;
    const body = fs.readFileSync(local(name), 'utf8');
    assert(body.length, 'Empty resource: ' + name);
    if (file.endsWith('.js')) new Script(body, {filename: name});
  }
  const present = fs.existsSync(path.join(root, model));
  assert(!requireModel || present, 'Build studio/model.js first. See README.md.');
  if (present) checkedModel(model);
  console.log(version, 'studio source checked.', present ? 'Model verified.' : 'Model not built.');
}

try {
  const [, , option, dest, ...rest] = process.argv;
  assert(!rest.length && (!dest || option === '--install'), 'Unexpected arguments');
  switch (option) {
    case undefined: studio(false); break;
    case '--model': studio(true); break;
    case '--inputs': {
      verify(assets.templateInputs);
      const geometry = gunzipSync(fs.readFileSync(local('sources/head.json.gz')), {maxOutputLength: 1024 * 1024});
      assert.equal(sha(geometry), assets.geometrySha256, 'Geometry digest mismatch');
      console.log('Template scripts and CC0 geometry verified.');
      break;
    }
    case '--runtime': verify(assets.runtime); console.log('Blender executable verified.'); break;
    case '--archive': verify(assets.archive); console.log('Blender ZIP verified.'); break;
    case '--install': {
      assert.match(dest, /^work[\\/]session-\d+-\d+-\d+$/);
      studio(false);
      const data = checkedModel(dest + '/model.js', dest + '/FaceMaker.blend');
      fs.writeFileSync(path.join(local('studio'), 'model.js'), data, {flag: 'wx'});
      console.log('Installed verified studio/model.js.');
      break;
    }
    default: throw Error('Options: --model, --inputs, --runtime, --archive');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
