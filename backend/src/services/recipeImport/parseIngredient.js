import { htmlToText } from './text.js';

/**
 * Turn one published ingredient line ("3 garlic cloves, finely chopped")
 * into the parts the app stores: a name ("Garlic"), an amount kept as text
 * ("3 cloves") and a note ("finely chopped") that goes in `description`.
 *
 * The output is display text, not maths: amounts stay as the recipe wrote
 * them, apart from tidier units and fractions. Lines the parser can't place
 * are marked `unsure` so the review screen points them out.
 */

const UNICODE_FRACTIONS = {
  '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5', '⅖': '2/5',
  '⅗': '3/5', '⅘': '4/5', '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
};
const PRETTY_FRACTIONS = { '1/2': '½', '1/3': '⅓', '2/3': '⅔', '1/4': '¼', '3/4': '¾', '1/8': '⅛', '3/8': '⅜', '5/8': '⅝', '7/8': '⅞' };

/** Spoken unit → how the app writes it. */
const UNIT_FORMS = [
  [/^(tablespoons?|tbsps?|tbs|tbl|tb|T)$/, 'tbsp'],
  [/^(teaspoons?|tsps?|t)$/, 'tsp'],
  [/^(grams?|grammes?|gr|gm|g)$/i, 'g'],
  [/^(kilograms?|kilos?|kgs?)$/i, 'kg'],
  [/^(millilit(?:er|re)s?|mls?)$/i, 'ml'],
  [/^(centilit(?:er|re)s?|cl)$/i, 'cl'],
  [/^(lit(?:er|re)s?|l|L)$/, 'L'],
  [/^(ounces?|oz)$/i, 'oz'],
  [/^(fl\.? ?oz|fluid ounces?)$/i, 'fl oz'],
  [/^(pounds?|lbs?)$/i, 'lb'],
  [/^(cups?|c)$/i, 'cup'],
  [/^(pints?|pt)$/i, 'pint'],
  [/^(quarts?|qt)$/i, 'quart'],
];

/** Words that measure without being a standard unit. Kept as written. */
const LOOSE_UNITS = [
  'cans?', 'tins?', 'jars?', 'packets?', 'packs?', 'packages?', 'bags?', 'boxes', 'box', 'bottles?', 'cartons?',
  'bunch(?:es)?', 'handfuls?', 'pinch(?:es)?', 'dash(?:es)?', 'splash(?:es)?', 'sprigs?', 'stalks?', 'sticks?',
  'cloves?', 'slices?', 'rashers?', 'heads?', 'bulbs?', 'knobs?', 'pieces?', 'sheets?', 'fillets?', 'cubes?',
  'drops?', 'leaves', 'stems?', 'punnets?', 'tubs?', 'blocks?', 'wedges?', 'ears?', 'thumbs?', 'pods?', 'loaf', 'loaves',
];
const STRICT_UNIT_WORDS =
  'tablespoons?|tbsps?|tbs|tbl|teaspoons?|tsps?|grams?|grammes?|gr|gm|g|kilograms?|kilos?|kgs?|millilit(?:er|re)s?|mls?|' +
  'centilit(?:er|re)s?|cl|lit(?:er|re)s?|l|ounces?|oz|fl\\.? ?oz|fluid ounces?|pounds?|lbs?|cups?|pints?|pt|quarts?|qt';
const UNIT_RE = new RegExp(`^(${STRICT_UNIT_WORDS}|${LOOSE_UNITS.join('|')})\\.?(?=\\s|$|[,)])`, 'i');
/** A unit written straight after the number: 200g, 1.5kg, 250ml. */
const GLUED_UNIT_RE = /^(\d+(?:[.,]\d+)?)(g|kg|ml|l|cl|oz|lb|lbs|tbsp|tsp)\b\.?/i;

const SIZE_WORDS = /^(large|small|medium|big|heaped|level|rounded|generous|scant|good|thick|thin|extra[- ]large|xl)\b/i;
/** Words that count the thing after its name: "3 garlic cloves". */
const TRAILING_COUNT = /\s+(cloves?|stalks?|sprigs?|fillets?|rashers?|slices?|sticks?|heads?|bulbs?|knobs?|ears?)$/i;
const CONTAINERS = /^(cans?|tins?|jars?|packets?|packs?|bags?|boxes|box|bottles?|cartons?|tubs?|punnets?|blocks?)\b/i;

/** A quantity: "2", "1.5", "1/2", "1 1/2", and ranges "2-3", "2 to 3", "2 or 3". */
const NUM = '\\d+(?:[.,]\\d+)?(?:\\s+\\d+\\/\\d+)?|\\d+\\/\\d+';
const QTY_RE = new RegExp(`^(${NUM})(?:\\s*(?:-|–|to|or)\\s*(${NUM}))?(?=\\s|$|[a-z])`, 'i');
const MULTI_RE = new RegExp(`^(${NUM})\\s*[x×]\\s*`, 'i');

/** Descriptive words that sometimes sit before a comma that is part of the name. */
const DESCRIPTORS = new Set([
  'boneless', 'skinless', 'skin-on', 'bone-in', 'large', 'small', 'medium', 'fresh', 'ripe', 'raw', 'cooked',
  'peeled', 'unpeeled', 'unsalted', 'salted', 'whole', 'dried', 'frozen', 'free-range', 'organic', 'lean',
  'extra', 'virgin', 'firm', 'hot', 'cold', 'warm', 'plain', 'good-quality', 'good', 'quality', 'store-bought',
  'homemade', 'shelled', 'deveined', 'pitted', 'seedless', 'mature', 'aged', 'smoked', 'mild', 'sharp',
]);

const TRAILING_NOTE = /\s+(to taste|to serve|for serving|for garnish|to garnish|as needed|if needed|optional|or to taste)$/i;
const ZEST_JUICE = /^((?:finely\s+)?(?:grated\s+)?(?:zest and juice|juice and zest|zest|juice|rind|zest and rind))\s+of\s+(.+)$/i;

/** Pantry staples that are left out of an imported recipe unless added back. */
const STAPLES = new Set([
  'salt', 'pepper', 'black pepper', 'ground black pepper', 'freshly ground black pepper', 'white pepper',
  'sea salt', 'kosher salt', 'flaky salt', 'table salt', 'fine salt', 'salt and pepper', 'salt and black pepper',
  'sea salt and black pepper', 'salt & pepper', 'water', 'cold water', 'warm water', 'hot water', 'boiling water',
  'iced water', 'ice', 'ice cubes', 'oil', 'olive oil', 'extra virgin olive oil', 'vegetable oil', 'cooking oil',
  'canola oil', 'neutral oil', 'oil spray', 'cooking spray', 'olive oil spray',
]);

/**
 * @param {string} name
 * @returns {boolean} true for salt, pepper, oil, water and the like
 */
export function isStaple(name) {
  return STAPLES.has(String(name ?? '').toLowerCase().replace(/\s+/g, ' ').trim());
}

/** "1 1/2" → "1½", "0.5" stays, "1/3" → "⅓". */
export function prettyNumber(text) {
  const t = String(text).trim().replace(',', '.');
  const mixed = t.match(/^(\d+)\s+(\d+\/\d+)$/);
  if (mixed) return `${mixed[1]}${PRETTY_FRACTIONS[mixed[2]] ?? ` ${mixed[2]}`}`;
  return PRETTY_FRACTIONS[t] ?? t;
}

/** @param {string} word */
function canonicalUnit(word) {
  const clean = word.replace(/\.$/, '');
  for (const [re, form] of UNIT_FORMS) {
    if (re.test(clean)) return form;
  }
  return clean.toLowerCase();
}

/** Plural "cup" for more than one; other canonical units don't change. */
function unitFor(unit, qtyText) {
  if (unit !== 'cup') return unit;
  const first = Number(String(qtyText).split(/[–\s/]/)[0].replace(',', '.'));
  const isFraction = /^\d+\/\d+$/.test(String(qtyText).trim()) || /^[½⅓⅔¼¾⅛⅜⅝⅞]$/.test(qtyText);
  return !isFraction && (first > 1 || /[–]/.test(qtyText) || /\d[½⅓⅔¼¾⅛]/.test(qtyText)) ? 'cups' : 'cup';
}

/** Clean a line: entities, bullets, fractions, dashes. */
function normalise(line) {
  let text = htmlToText(line);
  text = text.replace(/^[\s•●○◦▪▫■□▢☐☑✓✔·*–—-]+(?=\S)/, '');
  text = text.replace(/(\d)\s*([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/g, (m, d, f) => `${d} ${UNICODE_FRACTIONS[f]}`);
  text = text.replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/g, (f) => UNICODE_FRACTIONS[f]);
  text = text.replace(/⁄/g, '/');
  text = text.replace(/(\d)\s*[–—]\s*(\d)/g, '$1-$2');
  return text.replace(/\s+/g, ' ').trim();
}

/** True for "For the sauce:", "SAUCE", "Dressing:" and similar group labels. */
function isHeader(text) {
  if (/:$/.test(text) && !/\d/.test(text) && text.split(' ').length <= 6) return true;
  if (/^for the\b/i.test(text) && !/\d/.test(text) && text.split(' ').length <= 5) return true;
  return text.length > 2 && text.length <= 30 && text === text.toUpperCase() && /[A-Z]/.test(text) && !/\d/.test(text);
}

/** Pull parentheses out: amounts in other units are dropped, anything else becomes note text. */
function takeParentheses(text) {
  const notes = [];
  const rest = text.replace(/\s*\(([^()]*)\)/g, (match, inner) => {
    const body = inner.trim();
    const otherUnits = /^(about|approx\.?|approximately|around|roughly|~)?\s*\d/i.test(body) &&
      (new RegExp(`\\d\\s*(${STRICT_UNIT_WORDS})\\b`, 'i').test(body) || /\d\s*(g|kg|ml|oz|lb)\b/i.test(body));
    if (!otherUnits && body) notes.push(body);
    return '';
  });
  return { rest: rest.replace(/\s+/g, ' ').trim(), notes };
}

/** Separate a name from its note at the first real comma or dash. */
function splitNote(text) {
  const dash = text.match(/^(.*?)\s+[–—-]\s+(.+)$/);
  if (dash) return { core: dash[1], note: dash[2] };

  const parts = text.split(/,\s*/);
  if (parts.length === 1) return { core: text, note: '' };
  // "Boneless, skinless chicken thighs": the comma is inside the name.
  while (parts.length > 1) {
    const words = takeAmount(parts[0]).rest.toLowerCase().split(/\s+/).filter(Boolean);
    const onlyDescriptors = words.length > 0 && words.length <= 2 && words.every((w) => DESCRIPTORS.has(w));
    if (!onlyDescriptors) break;
    parts.splice(0, 2, `${parts[0]} ${parts[1]}`);
  }
  return { core: parts[0], note: parts.slice(1).join(', ') };
}

/**
 * Read the quantity and unit at the start of `text`.
 * @returns {{amount: string, rest: string}}
 */
function takeAmount(text) {
  let rest = text;
  const pieces = [];

  // "1 x 400g can": a count, then a size.
  const multi = rest.match(MULTI_RE);
  if (multi && /\d/.test(rest.slice(multi[0].length, multi[0].length + 1))) {
    pieces.push(`${prettyNumber(multi[1])} ×`);
    rest = rest.slice(multi[0].length);
  }

  const glued = rest.match(GLUED_UNIT_RE);
  let qtyText = '';
  if (glued) {
    qtyText = prettyNumber(glued[1]);
    pieces.push(`${qtyText} ${canonicalUnit(glued[2])}`);
    rest = rest.slice(glued[0].length).trim();
  } else {
    const qty = rest.match(QTY_RE);
    if (qty) {
      qtyText = qty[2] ? `${prettyNumber(qty[1])}–${prettyNumber(qty[2])}` : prettyNumber(qty[1]);
      rest = rest.slice(qty[0].length).trim();
      // "1 heaped tbsp": a size word before the unit.
      let sizeWord = '';
      const early = rest.match(SIZE_WORDS);
      if (early && rest.slice(early[0].length).trim().match(UNIT_RE)) {
        sizeWord = early[0].toLowerCase();
        rest = rest.slice(early[0].length).trim();
      }
      const glue = rest.match(/^(g|kg|ml|l|oz|lb)\b/i);
      let unit = '';
      const unitMatch = rest.match(UNIT_RE);
      if (glue || unitMatch) {
        const word = (unitMatch ?? glue)[0];
        unit = unitFor(canonicalUnit(word), qtyText);
        rest = rest.slice(word.length).trim();
      }
      pieces.push([qtyText, sizeWord, unit].filter(Boolean).join(' '));
    } else {
      // "a pinch of salt", "handful of herbs", "pinch salt"
      const loose = rest.match(/^(?:an?\s+)?(pinch|dash|splash|handful|knob|bunch|few|couple)\b(?:\s+of)?/i);
      if (loose) {
        rest = rest.slice(loose[0].length).trim();
        const unitAfter = rest.match(UNIT_RE);
        if (unitAfter) rest = rest.slice(unitAfter[0].length).trim();
        pieces.push([loose[1].toLowerCase(), unitAfter?.[0].toLowerCase()].filter(Boolean).join(' '));
      } else {
        const a = rest.match(/^an?\s+/i);
        if (a && rest.slice(a[0].length).match(UNIT_RE)) {
          const unitMatch = rest.slice(a[0].length).match(UNIT_RE);
          pieces.push(`1 ${unitFor(canonicalUnit(unitMatch[0]), '1')}`);
          rest = rest.slice(a[0].length + unitMatch[0].length).trim();
        }
      }
    }
  }

  // "100 g / 3.5 oz parmesan": the same amount in other units.
  const alternative = rest.match(new RegExp(`^\\/\\s*(?:${NUM})\\s*(?:${STRICT_UNIT_WORDS})\\.?(?=\\s|$)`, 'i'));
  if (pieces.length > 0 && alternative) rest = rest.slice(alternative[0].length).trim();

  // "400g can chickpeas", "2 x 400g tins"
  const container = rest.match(CONTAINERS);
  if (pieces.length > 0 && container) {
    pieces.push(container[0].toLowerCase());
    rest = rest.slice(container[0].length).trim();
  }

  // "2 large eggs": the size belongs with the amount.
  const size = rest.match(SIZE_WORDS);
  if (pieces.length > 0 && size && rest.split(' ').length > 1) {
    pieces.push(size[0].toLowerCase());
    rest = rest.slice(size[0].length).trim();
  }

  return { amount: pieces.join(' ').replace(/×\s+/, '× ').trim(), rest };
}

const capitalise = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);

/**
 * @typedef {object} ParsedIngredient
 * @property {string} raw - the line as published
 * @property {string} name
 * @property {string} amount
 * @property {string} description - the note
 * @property {boolean} unsure - the review should point this line out
 * @property {boolean} header - a group label, not an ingredient
 */

/**
 * @param {string} rawLine
 * @returns {ParsedIngredient}
 */
export function parseIngredient(rawLine) {
  const raw = htmlToText(rawLine);
  let text = normalise(rawLine);
  if (!text) return { raw, name: '', amount: '', description: '', unsure: true, header: false };
  if (isHeader(text)) return { raw, name: '', amount: '', description: '', unsure: false, header: true };

  // "1 (400g) can beans" and "1 can (400g) beans": the size goes in the amount.
  const sized = new RegExp(`^(${NUM})\\s*\\(([^()]*\\d[^()]*)\\)\\s*(${CONTAINERS.source.slice(2, -3)})\\b`, 'i');
  const sizedAfter = new RegExp(`^(${NUM})\\s*(${CONTAINERS.source.slice(2, -3)})\\s*\\(([^()]*\\d[^()]*)\\)`, 'i');
  text = text
    .replace(sized, (m, n, size, box) => `${n} x ${size} ${box}`)
    .replace(sizedAfter, (m, n, box, size) => `${n} x ${size} ${box}`);

  const notes = [];
  const parens = takeParentheses(text);
  text = parens.rest;

  const split = splitNote(text);
  text = split.core.trim();
  if (split.note) notes.push(split.note);
  notes.push(...parens.notes);

  const trailing = text.match(TRAILING_NOTE);
  if (trailing) {
    notes.push(trailing[1]);
    text = text.slice(0, trailing.index).trim();
  }

  let { amount, rest } = takeAmount(text);

  const zest = rest.match(ZEST_JUICE);
  if (zest) {
    notes.unshift(zest[1].toLowerCase());
    ({ amount, rest } = amount ? { amount, rest: zest[2] } : takeAmount(zest[2]));
  }

  // A quantity written after the name: "Chicken thighs 500g".
  if (!amount) {
    const after = rest.match(/\s+(\d+(?:[.,]\d+)?\s*(?:g|kg|ml|l|oz|lb)|\d+(?:[.,]\d+)?)$/i);
    if (after) {
      amount = takeAmount(after[1].trim()).amount;
      rest = rest.slice(0, after.index).trim();
    }
  }

  let name = rest.replace(/^of\s+/i, '').replace(/[.;:]+$/, '').replace(/\s+/g, ' ').trim();

  const count = name.match(TRAILING_COUNT);
  const bareAmount = /^[\d½⅓⅔¼¾⅛⅜⅝⅞–.,\s]+$/.test(amount);
  if (count && bareAmount && name.split(' ').length > 1) {
    amount = `${amount} ${count[1].toLowerCase()}`;
    name = name.slice(0, count.index).trim();
  }
  if (/\s+leaves$/i.test(name) && name.split(' ').length > 1) {
    notes.push('leaves');
    name = name.replace(/\s+leaves$/i, '').trim();
  }

  if (name.length > 80) {
    const cut = name.lastIndexOf(' ', 80);
    notes.unshift(name.slice(cut > 20 ? cut : 80).trim());
    name = name.slice(0, cut > 20 ? cut : 80).trim();
  }

  const description = notes.map((n) => n.trim()).filter(Boolean).join(', ');
  const unsure = !name || /\d/.test(name) || (!amount && /\d/.test(raw) && !/\d/.test(description));

  return { raw, name: capitalise(name), amount, description, unsure, header: false };
}

/** Lines that read like method steps rather than ingredients. */
const STEP_START = /^(step\s*\d|preheat|heat|stir|bake|cook|mix|place|combine|serve|bring|remove|pour|whisk|simmer|fry|boil|roast|blend|transfer|meanwhile|set aside|let\s|allow|cover|reduce|toss|drain|spoon|divide|repeat|once|while|when|in a\s|using\s)/i;
const METHOD_HEADER = /^(method|instructions|directions|steps|preparation|how to make( it)?)\s*:?$/i;
const INGREDIENT_HEADER = /^(ingredients?|you will need|you'll need|shopping list)\s*:?$/i;

/**
 * Split pasted text into ingredient lines. Stops at a "Method" heading and
 * skips lines that read like instructions.
 * @param {string} text
 * @returns {string[]}
 */
export function linesFromText(text) {
  const out = [];
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.replace(/^[\s•●○◦▪▫■□▢☐☑✓✔·*–—-]+/, '').replace(/^\d+[.)]\s+(?=[A-Za-z])/, (m) => (/^\d+[.)]\s+[A-Z][a-z]+\s+\w+\s+\w+\s+\w+/.test(rawLine.trim()) ? '' : m)).trim();
    if (!line) continue;
    if (METHOD_HEADER.test(line)) break;
    if (INGREDIENT_HEADER.test(line)) continue;
    if (line.length > 120) continue;
    if (STEP_START.test(line) && line.split(' ').length > 4) continue;
    out.push(line);
  }
  return out.slice(0, 100);
}
