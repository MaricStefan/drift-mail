// Decides which attachments the app can show itself. The file's own bytes decide, not the type the sender claims.
const TEXT_NAME = /\.(txt|text|log|md|markdown|csv|tsv|json|xml|ya?ml|ini|cfg|conf|toml|ics|vcf|srt|diff|patch|sql|css|[cm]?js|jsx|tsx?|py|rb|go|rs|java|kt|cs|c|h|cpp|hpp|php|sh|ps1|bat|asc)$/i;
const TEXT_LIMIT = 500_000;

function imageType(b) {
  const ascii = (from, to) => b.subarray(from, to).toString('latin1');
  if (b.length < 12) return null;
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (/^GIF8[79]a/.test(ascii(0, 6))) return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(4, 8) === 'ftyp' && /avi[fs]/.test(ascii(8, 32))) return 'image/avif';
  if (ascii(0, 2) === 'BM' && b.readUInt32LE(2) === b.length) return 'image/bmp';
  return null;
}

/** Returns { kind, mime } or null when the file can only be saved. */
export function viewable({ filename = '', contentType = '', content }) {
  if (!content?.length) return null;
  if (content.subarray(0, 1024).includes('%PDF-')) return { kind: 'pdf', mime: 'application/pdf' };
  const mime = imageType(content);
  if (mime) return { kind: 'image', mime };
  const plain = TEXT_NAME.test(filename) || (/^text\//i.test(contentType) && !/^text\/html/i.test(contentType) && !/\.\w+$/.test(filename));
  const wide = (content[0] === 0xff && content[1] === 0xfe) || (content[0] === 0xfe && content[1] === 0xff);
  if (plain && (wide || !content.subarray(0, 8192).includes(0))) return { kind: 'text', mime: 'text/plain' };
  return null;
}

export function decodeText(content) {
  const read = (label, options) => new TextDecoder(label, options).decode(content);
  let text;
  if (content[0] === 0xff && content[1] === 0xfe) text = read('utf-16le');
  else if (content[0] === 0xfe && content[1] === 0xff) text = read('utf-16be');
  else {
    try {
      text = read('utf-8', { fatal: true });
    } catch {
      text = read('windows-1252');
    }
  }
  return { text: text.slice(0, TEXT_LIMIT), cut: text.length > TEXT_LIMIT };
}
