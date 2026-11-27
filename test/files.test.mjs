import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBundle, parseBundle, safeName, uniqueNames, textOrNull, BundleError, BUNDLE_HEADER } from '../src/core/files.js';
import { utf8 } from '../src/core/bytes.js';
import { parseFrame } from '../src/core/format.js';
import * as cr from '../src/core/crypto.js';

const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));

test('pacote: ida e volta exata de texto, binário, vazio e nota', () => {
  const files = [
    { name: 'seed.txt', bytes: utf8.encode('linha 1\nFIM\nARQUIVO texto 3 x\n---\r\nação ✓') },
    { name: 'bom.txt', bytes: Uint8Array.of(0xef, 0xbb, 0xbf, 0x41, 0x0a) },
    { name: 'chave.bin', bytes: rnd(300) },
    { name: 'vazio', bytes: new Uint8Array(0) },
    { name: 'zero.dat', bytes: Uint8Array.of(0x41, 0, 0x42) },
    { name: 'invalido.dat', bytes: Uint8Array.of(0xc3, 0x28) },
  ];
  for (const note of ['', 'Para os herdeiros:\nFIM\n']) {
    const text = buildBundle({ note, files });
    assert.ok(text.startsWith(BUNDLE_HEADER + '\n'));
    const back = parseBundle(text);
    assert.equal(back.note, note);
    assert.deepEqual(back.files.map((f) => f.name), files.map((f) => f.name));
    back.files.forEach((f, i) => assert.deepEqual(f.bytes, files[i].bytes));
    assert.deepEqual(back.files.map((f) => f.kind), ['texto', 'texto', 'base64', 'texto', 'base64', 'base64']);
  }
});

test('pacote: texto comum não é pacote; pacote malformado ou mais novo é recusado', () => {
  assert.equal(parseBundle('Seed: abandon ability'), null);
  assert.equal(parseBundle('RELICARIO-ARQUIVOSX 1\n'), null);
  const ok = buildBundle({ files: [{ name: 'a.txt', bytes: utf8.encode('abc') }] });
  assert.throws(() => parseBundle(ok.replace('RELICARIO-ARQUIVOS 1', 'RELICARIO-ARQUIVOS 2')), BundleError);
  assert.throws(() => parseBundle(ok.replace('texto 3', 'texto 4')), BundleError);
  assert.throws(() => parseBundle(ok.replace('texto 3', 'texto 03')), BundleError);
  assert.throws(() => parseBundle(ok.slice(0, -1)), BundleError);
  assert.throws(() => parseBundle(ok + 'x'), BundleError);
  assert.throws(() => parseBundle(`${BUNDLE_HEADER}\nFIM\n`), BundleError);
  assert.throws(() => parseBundle(`${BUNDLE_HEADER}\nARQUIVO base64 4 a\nA@==\nFIM\n`), BundleError);
  assert.throws(() => parseBundle(`${BUNDLE_HEADER}\nARQUIVO zip 1 a\nA\nFIM\n`), BundleError);
  // Cabeçalho mínimo, sem comentário, também é aceito.
  assert.equal(parseBundle('RELICARIO-ARQUIVOS 1\nARQUIVO base64 4 a\nQQ==\nFIM\n').files[0].bytes[0], 0x41);
});

test('pacote: nomes seguros e sem repetição', () => {
  assert.equal(safeName('../../etc/passwd'), '.._.._etc_passwd');
  assert.equal(safeName('..'), 'arquivo');
  assert.equal(safeName('C:\\x\\y.txt'), 'C__x_y.txt');
  assert.equal(safeName('foto\u202egpj.exe'), 'fotogpj.exe');
  assert.equal(safeName('CON.txt'), '_CON.txt');
  assert.equal(safeName('a\nb\u0000c. . '), 'abc');
  assert.equal(safeName('.env'), '.env');
  assert.equal(Array.from(safeName('x'.repeat(500))).length, 120);
  assert.deepEqual(uniqueNames(['a.txt', 'A.txt', 'a.txt', 'b']), ['a.txt', 'A (2).txt', 'a (3).txt', 'b']);
  // Nome perigoso escrito à mão no pacote é saneado na leitura.
  const back = parseBundle(`${BUNDLE_HEADER}\nARQUIVO texto 1 ../x\nA\nFIM\n`);
  assert.equal(back.files[0].name, '.._x');
});

test('pacote: textOrNull', () => {
  assert.equal(textOrNull(utf8.encode('olá\tmundo\r\n')), 'olá\tmundo\r\n');
  assert.equal(textOrNull(Uint8Array.of(0x1b)), null);
  assert.equal(textOrNull(Uint8Array.of(0xff)), null);
});

test('pacote: cifra e decifra como texto v1', async () => {
  const files = [{ name: 'k.bin', bytes: rnd(200) }, { name: 'n.txt', bytes: utf8.encode('nota\n') }];
  const text = buildBundle({ note: 'oi', files });
  assert.ok(cr.sizeInfo(text).fits);
  const c = await cr.createRelicario({ text, mode: 1, passwords: ['senha de teste longa'], random: async (n) => rnd(n), kdf: { m: 256, t: 1, p: 1 } });
  const got = await cr.openRelicario(c.contentObject, [{ part: parseFrame(c.keyParts[0]), password: 'senha de teste longa' }]);
  assert.equal(got, text);
  assert.deepEqual(parseBundle(got).files[0].bytes, files[0].bytes);
});
