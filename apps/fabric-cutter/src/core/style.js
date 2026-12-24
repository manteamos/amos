// What the app knows how to draft. Shared by the style form, the photo reader and the drafting code.

const opt = (label, options, def) => ({ label, options, def });
const FIT = { slim: 'Slim', regular: 'Regular', loose: 'Loose' };

export const STYLES = {
  trousers: {
    label: 'Trousers',
    fields: {
      fit: opt('Fit', FIT, 'regular'),
      pleats: opt('Front pleats, each side', { 0: 'None', 1: 'One', 2: 'Two' }, '0'),
      frontPocket: opt('Front pockets', { slant: 'Slanted', side: 'In the side seam', none: 'None' }, 'slant'),
      backPocket: opt('Back patch pockets', { 0: 'None', 1: 'One', 2: 'Two' }, '2'),
    },
  },
  shirt: {
    label: 'Shirt or kaftan top',
    fields: {
      fit: opt('Fit', FIT, 'regular'),
      sleeve: opt('Sleeves', { long: 'Long with cuff', short: 'Short', none: 'None' }, 'long'),
      collar: opt('Collar', { shirt: 'Shirt collar', stand: 'Stand (mandarin) collar', none: 'Round neck, no collar' }, 'shirt'),
      opening: opt('Front opening', { full: 'Buttons all the way', half: 'Part way (kaftan)', none: 'None' }, 'full'),
      chestPocket: opt('Chest pockets', { 0: 'None', 1: 'One', 2: 'Two' }, '1'),
      yoke: opt('Back yoke', { yes: 'Yes', no: 'No' }, 'yes'),
      hem: opt('Hem', { curved: 'Curved', straight: 'Straight' }, 'curved'),
    },
  },
};

// Body measurements in mm. `when` hides one that the chosen style does not use.
const m = (label, how, def, min, max, when) => ({ label, how, def, min, max, when });
export const MEASURES = {
  trousers: {
    waist: m('Waist', 'Round, where the trousers will sit', 860, 550, 1600),
    hip: m('Hip (seat)', 'Round the fullest part', 1020, 700, 1700),
    length: m('Trouser length', 'Side, waist to hem', 1040, 350, 1300),
    inseam: m('Inside leg', 'Crotch to hem', 790, 80, 1050),
    knee: m('Knee width', 'Round the finished trouser knee', 460, 280, 900),
    bottom: m('Bottom width', 'Round the finished hem', 400, 220, 900),
  },
  shirt: {
    chest: m('Chest', 'Round the fullest part', 1000, 600, 1700),
    waist: m('Belly', 'Round the fullest part', 900, 500, 1700),
    hip: m('Hip', 'Round the fullest part', 1000, 600, 1700),
    shoulder: m('Shoulder', 'Across the back, point to point', 460, 280, 650),
    neck: m('Neck', 'Round the base', 390, 260, 600),
    length: m('Top length', 'Shoulder at the neck, down to hem', 760, 400, 1500),
    sleeve: m('Sleeve length', 'Shoulder point to end of sleeve', 630, 100, 850, (s) => s.sleeve !== 'none'),
    arm: m('Upper arm', 'Round the fullest part', 340, 180, 650, (s) => s.sleeve !== 'none'),
    wrist: m('Wrist', 'Round', 180, 110, 320, (s) => s.sleeve === 'long'),
  },
};

export const defaultStyle = (garment) => Object.fromEntries(Object.entries(STYLES[garment].fields).map(([k, f]) => [k, f.def]));
export const defaultMeasures = (garment) => Object.fromEntries(Object.entries(MEASURES[garment]).map(([k, f]) => [k, f.def]));

/** Keep only known choices, filling the rest with defaults. */
export function cleanStyle(garment, raw = {}) {
  return Object.fromEntries(Object.entries(STYLES[garment].fields).map(([k, f]) => [k, Object.hasOwn(f.options, String(raw?.[k])) ? String(raw[k]) : f.def]));
}

/** JSON Schema for the photo reader's answer. */
export function styleSchema() {
  const object = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
  const fields = (g) => object(Object.fromEntries(Object.entries(STYLES[g].fields).map(([k, f]) => [k, { type: 'string', enum: Object.keys(f.options), description: `${f.label}: ${Object.entries(f.options).map(([a, b]) => `${a} = ${b}`).join('; ')}` }])));
  return object({
    garment: { type: 'string', enum: [...Object.keys(STYLES), 'other'], description: 'other = anything that is not trousers, shorts, a shirt or a kaftan top' },
    description: { type: 'string', description: 'One plain sentence naming the garment and its main features' },
    trousers: fields('trousers'),
    shirt: fields('shirt'),
    unsure: { type: 'array', items: { type: 'string' }, description: 'Features that are hidden or unclear in the photo and were guessed, in a few plain words each' },
    cannotDraft: { type: 'array', items: { type: 'string' }, description: 'Visible features that none of the choices cover, such as a hood, cargo pocket or embroidery panel' },
  });
}

export const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];

// How much each measurement grows when the main ones (waist, hip, chest) grow by 1.
// Common starting proportions, not a standard: a size chart from your own customers is better.
const GROWTH = {
  trousers: { waist: 1, hip: 1, length: 0.2, inseam: 0.1, knee: 0.35, bottom: 0.25 },
  shirt: { chest: 1, waist: 1, hip: 1, shoulder: 0.25, neck: 0.25, length: 0.3, sleeve: 0.2, arm: 0.35, wrist: 0.1 },
};

/** Measurements for another size, `step` mm per size away from the base size. */
export function gradeMeasures(garment, measures, base, size, step) {
  const by = (SIZES.indexOf(size) - SIZES.indexOf(base)) * step;
  return Object.fromEntries(Object.entries(measures).map(([k, v]) => [k, v + by * (GROWTH[garment][k] ?? 0)]));
}
