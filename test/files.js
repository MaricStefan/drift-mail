// Small hand-made files for the preview: PDFs (plain, scripted, locked) and a PNG.
import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

const md5 = (...parts) => createHash('md5').update(Buffer.concat(parts)).digest();
function rc4(key, data) {
  const s = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i += 1) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  let i = 0;
  let j = 0;
  return Buffer.from(data.map((b) => {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    return b ^ s[(s[i] + s[j]) & 255];
  }));
}
const PAD = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');

/** pages: arrays of content stream text. Options: link, script (runs on open), password. */
export function makePdf(pages, { link = null, script = null, password = null } = {}) {
  const id = md5(Buffer.from('drift'));
  let key = null;
  let owner = null;
  if (password !== null) {
    const padded = Buffer.concat([Buffer.from(password), PAD]).subarray(0, 32);
    owner = rc4(md5(padded).subarray(0, 5), padded);
    key = md5(padded, owner, Buffer.from([0xfc, 0xff, 0xff, 0xff]), id).subarray(0, 5);
  }
  const objects = [];
  const first = 5;
  const kids = pages.map((_, i) => `${first + i * 2} 0 R`).join(' ');
  objects[1] = `<< /Type /Catalog /Pages 2 0 R ${script ? `/OpenAction << /S /JavaScript /JS (${script}) >>` : ''} >>`;
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objects[4] = link ? `<< /Type /Annot /Subtype /Link /Rect [60 60 300 90] /Border [0 0 0] /A << /S /URI /URI (${link}) >> >>` : '<< >>';
  pages.forEach((text, i) => {
    const n = first + i * 2;
    objects[n] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> ${link ? '/Annots [4 0 R]' : ''} /Contents ${n + 1} 0 R >>`;
    let body = Buffer.from(text, 'latin1');
    if (key) body = rc4(md5(key, Buffer.from([(n + 1) & 255, (n + 1) >> 8, 0, 0, 0])).subarray(0, 10), body);
    objects[n + 1] = Buffer.concat([Buffer.from(`<< /Length ${body.length} >>\nstream\n`), body, Buffer.from('\nendstream')]);
  });
  const parts = [Buffer.from('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let at = parts[0].length;
  const offsets = [];
  for (let n = 1; n < objects.length; n += 1) {
    const chunk = Buffer.concat([Buffer.from(`${n} 0 obj\n`), Buffer.from(objects[n]), Buffer.from('\nendobj\n')]);
    offsets[n] = at;
    at += chunk.length;
    parts.push(chunk);
  }
  const lock = key ? `/Encrypt << /Filter /Standard /V 1 /R 2 /O <${owner.toString('hex')}> /U <${rc4(key, PAD).toString('hex')}> /P -4 >>` : '';
  parts.push(Buffer.from(`xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length} /Root 1 0 R /ID [<${id.toString('hex')}> <${id.toString('hex')}>] ${lock} >>\nstartxref\n${at}\n%%EOF\n`));
  return Buffer.concat(parts);
}

const words = (x, y, size, text) => `BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET\n`;
/** A tidy drawing for the demo. */
export function sitePlan() {
  const plan = `0.10 0.18 0.30 rg\n${words(60, 770, 26, 'Site plan, second pass')}0.4 0.47 0.56 rg\n${words(60, 746, 12, 'Northlight Studio, scale 1:200')}`
    + '0.90 0.94 0.90 rg 60 330 475 380 re f\n0.82 0.85 0.88 rg 60 480 475 46 re f\n0.99 0.80 0.52 rg 110 560 170 110 re f\n0.55 0.70 0.86 rg 330 560 150 110 re f\n0.70 0.80 0.66 rg 110 360 120 90 re f\n'
    + '0.10 0.18 0.30 RG 1.5 w 60 330 475 380 re S 110 560 170 110 re S 330 560 150 110 re S 110 360 120 90 re S\n0.10 0.18 0.30 rg\n'
    + words(150, 610, 13, 'Workshop') + words(372, 610, 13, 'Studio') + words(130, 402, 13, 'Bike shelter') + words(250, 498, 12, 'North entrance')
    + words(60, 290, 13, 'The path no longer crosses the loading bay.') + '0.11 0.37 0.77 rg\n' + words(62, 70, 12, 'Read the site constraints online');
  const notes = `0.10 0.18 0.30 rg\n${words(60, 770, 26, 'Notes')}${words(60, 730, 13, '1. Turning circle by the gate: 9 m')}${words(60, 706, 13, '2. The bike shelter could lose one bay')}`;
  return makePdf([plan, notes], { link: 'https://example.test/site/constraints' });
}

export function makePng(width = 900, height = 600) {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const hill = y > height * 0.62 + Math.sin(x / 90) * 46 + Math.sin(x / 31) * 12;
      const t = y / height;
      const at = y * (width * 3 + 1) + 1 + x * 3;
      rows.set(hill ? [38, 78 - t * 20, 74] : [70 + t * 180, 110 + t * 90, 190 - t * 30], at);
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
