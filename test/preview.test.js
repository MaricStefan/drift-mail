import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeText, viewable } from '../src/main/preview.js';
import { makePdf, makePng } from './files.js';

const kind = (filename, content, contentType = 'application/octet-stream') => viewable({ filename, contentType, content: Buffer.from(content) })?.kind ?? null;

test('trusts the bytes of a file, not its name or claimed type', () => {
  assert.equal(kind('scan', makePdf(['']), 'application/octet-stream'), 'pdf');
  assert.equal(kind('photo.bin', makePng(4, 4)), 'image');
  assert.equal(kind('notes.txt', 'hello'), 'text');
  assert.equal(kind('README', 'hello', 'text/plain'), 'text');
  assert.equal(kind('invoice.pdf', '<html><script>1</script>', 'application/pdf'), null);
  assert.equal(kind('photo.png', '<svg onload="x()"/>', 'image/png'), null);
  assert.equal(kind('login.html', '<form>', 'text/html'), null);
  assert.equal(kind('setup.txt', 'MZ\0\0\0'), null);
  assert.equal(kind('setup.exe', 'plain words', 'text/plain'), null);
  assert.equal(kind('empty.txt', ''), null);
});

test('reads text in common encodings and cuts very long files', () => {
  assert.equal(decodeText(Buffer.from('višnja')).text, 'višnja');
  assert.equal(decodeText(Buffer.from('\ufeffvišnja', 'utf16le')).text, 'višnja');
  assert.equal(decodeText(Buffer.from([0x63, 0x61, 0x66, 0xe9])).text, 'café');
  const long = decodeText(Buffer.alloc(600_000, 'a'));
  assert.equal(long.cut, true);
  assert.equal(long.text.length, 500_000);
});
