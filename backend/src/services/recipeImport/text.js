/**
 * Small text helpers for turning bits of web pages into plain text.
 */

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', deg: '°', times: '×',
  frac12: '½', frac13: '⅓', frac14: '¼', frac34: '¾', frac23: '⅔', frac18: '⅛',
  frac38: '⅜', frac58: '⅝', frac78: '⅞', frac15: '⅕', frac16: '⅙', eacute: 'é',
  egrave: 'è', ecirc: 'ê', agrave: 'à', aacute: 'á', iacute: 'í', oacute: 'ó',
  uacute: 'ú', ntilde: 'ñ', ccedil: 'ç', uuml: 'ü', ouml: 'ö', auml: 'ä', reg: '®',
  trade: '™', copy: '©', frasl: '⁄', middot: '·', bull: '•',
};

/**
 * Decode HTML entities (named, decimal and hex). Runs twice, because some
 * sites double-encode (`&amp;frac12;`).
 * @param {string} text
 * @returns {string}
 */
export function decodeEntities(text) {
  let out = String(text ?? '');
  for (let pass = 0; pass < 2; pass++) {
    out = out.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (match, body) => {
      if (body[0] === '#') {
        const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match;
      }
      return NAMED_ENTITIES[body.toLowerCase()] ?? match;
    });
  }
  return out;
}

/**
 * HTML fragment to one line of plain text.
 * @param {string} html
 * @returns {string}
 */
export function htmlToText(html) {
  return decodeEntities(
    String(html ?? '')
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
