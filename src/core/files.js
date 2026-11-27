// Pacote de arquivos: vários arquivos (e uma nota opcional) dentro do texto de um Relicário.
// Fica ACIMA do formato v1: o pacote é um texto UTF-8 comum, cifrado como qualquer outro.
// Leitores antigos mostram o pacote como texto; ele é legível e recuperável à mão.
//
//   RELICARIO-ARQUIVOS 1 <comentário livre até o fim da linha>
//   NOTA <N>                      (opcional, só como primeira seção)
//   <N bytes>
//   ARQUIVO <texto|base64> <N> <nome>
//   <N bytes>
//   …
//   FIM
//
// Cada seção é a linha de cabeçalho, exatamente N bytes (UTF-8) e um "\n". Vale a
// contagem de bytes, não o conteúdo: um arquivo pode conter linhas iguais a "FIM".
// `base64`: RFC 4648 com "=", em linhas de 76 caracteres separadas por "\n" (contadas em N).
import { utf8 } from './bytes.js';

export const BUNDLE_MAGIC = 'RELICARIO-ARQUIVOS';
export const BUNDLE_VERSION = 1;
export const BUNDLE_HEADER = `${BUNDLE_MAGIC} ${BUNDLE_VERSION} · pacote de arquivos: abra com o Relicário 1.1 ou posterior para baixá-los`;
export const MAX_NAME_CHARS = 120;
export const MAX_FILES = 1000;

const B64_LINE = 76;
const NL = 10;

// Texto se for UTF-8 válido sem caracteres de controle (exceto tab, LF, CR, FF).
// ignoreBOM: o BOM, se houver, fica no conteúdo, e os bytes voltam idênticos.
export function textOrNull(bytes) {
  let s;
  try {
    s = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
  return /[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(s) ? null : s;
}

// Nome seguro para gravar em qualquer sistema: sem caminho, sem controle nem inversão de
// direção (que disfarça "gpj.exe" como "exe.jpg"), sem caracteres proibidos no Windows.
export function safeName(name) {
  let s = String(name ?? '').normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[/\\:*?"<>|]/g, '_')
    .trim()
    .replace(/[. ]+$/, '');
  s = Array.from(s).slice(0, MAX_NAME_CHARS).join('').replace(/[. ]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = `_${s}`;
  return s || 'arquivo';
}

// Nomes seguros e sem repetição (sem diferenciar maiúsculas): "a.txt", "a (2).txt".
export function uniqueNames(names) {
  const used = new Set();
  return names.map((n) => {
    const base = safeName(n);
    const dot = base.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [base.slice(0, dot), base.slice(dot)] : [base, ''];
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${stem} (${i})${ext}`;
    used.add(name.toLowerCase());
    return name;
  });
}

function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const b64 = btoa(bin);
  const lines = [];
  for (let i = 0; i < b64.length; i += B64_LINE) lines.push(b64.slice(i, i + B64_LINE));
  return lines.join('\n');
}

function fromBase64(text) {
  const s = text.replace(/\n/g, '');
  if (s.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) throw new Error('base64 inválido');
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// files: [{ name, bytes }]. Devolve o texto do pacote.
export function buildBundle({ note = '', files }) {
  if (!files.length) throw new Error('Pacote sem arquivos.');
  if (files.length > MAX_FILES) throw new Error('Arquivos demais.');
  const names = uniqueNames(files.map((f) => f.name));
  const parts = [BUNDLE_HEADER, '\n'];
  if (note) parts.push(`NOTA ${utf8.encode(note).length}\n`, note, '\n');
  files.forEach((f, i) => {
    const text = textOrNull(f.bytes);
    const body = text ?? toBase64(f.bytes);
    parts.push(`ARQUIVO ${text !== null ? 'texto' : 'base64'} ${utf8.encode(body).length} ${names[i]}\n`, body, '\n');
  });
  parts.push('FIM\n');
  return parts.join('');
}

export class BundleError extends Error {}

// Devolve null se o texto não é um pacote; { note, files: [{ name, kind, bytes }] } se é;
// lança BundleError se parece um pacote mas está malformado ou é de versão mais nova.
export function parseBundle(text) {
  const m = /^RELICARIO-ARQUIVOS (\d{1,6})(?:[ \n]|$)/.exec(text);
  if (!m) return null;
  if (Number(m[1]) !== BUNDLE_VERSION) throw new BundleError(`Pacote de arquivos de versão ${m[1]}, mais nova que este Relicário. Use uma versão mais recente do Relicário.`);
  const bytes = utf8.encode(text);
  const dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let pos = 0;
  const line = () => {
    const end = bytes.indexOf(NL, pos);
    if (end < 0) throw new BundleError('Pacote de arquivos incompleto.');
    const s = dec.decode(bytes.subarray(pos, end));
    pos = end + 1;
    return s;
  };
  const take = (n) => {
    if (pos + n + 1 > bytes.length || bytes[pos + n] !== NL) throw new BundleError('Pacote de arquivos com tamanho errado.');
    const out = bytes.slice(pos, pos + n);
    pos += n + 1;
    return out;
  };
  const count = (s) => {
    if (!/^(0|[1-9]\d{0,8})$/.test(s)) throw new BundleError('Pacote de arquivos com tamanho inválido.');
    return Number(s);
  };

  line(); // cabeçalho (o comentário depois da versão é livre)
  let note = '';
  const files = [];
  for (let first = true; ; first = false) {
    const head = line();
    if (head === 'FIM') break;
    let r;
    if (first && (r = /^NOTA (\S+)$/.exec(head))) {
      note = dec.decode(take(count(r[1])));
    } else if ((r = /^ARQUIVO (texto|base64) (\S+) (.+)$/.exec(head))) {
      if (files.length >= MAX_FILES) throw new BundleError('Pacote com arquivos demais.');
      const body = take(count(r[2]));
      let data = body;
      if (r[1] === 'base64') {
        try {
          data = fromBase64(dec.decode(body));
        } catch {
          throw new BundleError(`Arquivo “${safeName(r[3])}” com base64 inválido.`);
        }
      }
      files.push({ name: r[3], kind: r[1], bytes: data });
    } else {
      throw new BundleError('Pacote de arquivos com seção desconhecida.');
    }
  }
  if (pos !== bytes.length) throw new BundleError('Pacote de arquivos com dados depois do fim.');
  if (!files.length) throw new BundleError('Pacote de arquivos vazio.');
  const names = uniqueNames(files.map((f) => f.name));
  return { note, files: files.map((f, i) => ({ ...f, name: names[i] })) };
}
