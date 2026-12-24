// Ask Claude what style a garment photo shows. Only the photo is sent; no measurements or names.
import { STYLES, cleanStyle, styleSchema } from '../src/core/style.js';

const PROMPT = `This photo is from a tailor who wants to draft a sewing pattern in the same style.
Describe only the clothing. If there are several garments, choose the one the photo is mainly about.
Fill in the choices for both trousers and shirt; the one that does not match the garment is ignored, so any value will do there.
Shorts count as trousers. A kaftan, tunic, smock or polo top counts as shirt.
Judge fit from how the cloth sits on the body, not from the wearer's size.
List anything you had to guess because it is hidden, such as back pockets in a front view.
List visible features that the choices cannot express.`;

export class StyleError extends Error { constructor(message, status = 502) { super(message); this.status = status; } }

/** @param {string} data base64 JPEG */
export async function readStyle(data) {
  let Anthropic;
  try { ({ default: Anthropic } = await import('@anthropic-ai/sdk')); } catch { throw new StyleError('The photo reader is not installed. Run "npm install" in the app folder, then start the app again.', 503); }
  let res;
  try {
    const client = new Anthropic({ maxRetries: 2, timeout: 60_000 });
    res = await client.beta.messages.create({
      model: process.env.STYLE_MODEL || 'claude-opus-5-6',
      max_tokens: 16000,
      // If the first model declines a harmless photo, another model answers in the same call.
      betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: styleSchema() } },
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }, { type: 'text', text: PROMPT }] }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new StyleError('Claude did not accept the sign-in. Check the API key in the .env file.', 401);
    if (e instanceof Anthropic.RateLimitError) throw new StyleError('Too many photos at once. Wait a minute and try again.', 429);
    if (e instanceof Anthropic.APIConnectionError) throw new StyleError('Could not reach Claude. Check the internet connection, or choose the style by hand.', 503);
    if (e instanceof Anthropic.APIError) { console.error('Style reader:', e.status, e.message); throw new StyleError(/credit|billing/i.test(e.message) ? 'The Claude account has no credit left.' : 'Claude could not read this photo. Try again, or choose the style by hand.'); }
    console.error('Style reader:', e.message);
    throw new StyleError('No Claude API key is set up yet. See "Reading photos" in the README, or choose the style by hand.', 503);
  }
  if (res.stop_reason !== 'end_turn') throw new StyleError('Claude could not describe this photo. Try a clearer one, or choose the style by hand.');
  let raw;
  try { raw = JSON.parse(res.content.filter((b) => b.type === 'text').map((b) => b.text).join('')); } catch { throw new StyleError('Claude gave an unreadable answer. Try again.'); }
  const list = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 8).map((x) => x.slice(0, 160)) : []);
  const garment = Object.hasOwn(STYLES, raw.garment) ? raw.garment : 'other';
  return { garment, style: garment === 'other' ? null : cleanStyle(garment, raw[garment]), description: String(raw.description ?? '').slice(0, 300), unsure: list(raw.unsure), cannotDraft: list(raw.cannotDraft) };
}
