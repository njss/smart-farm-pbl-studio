// POST /api/register  { name, email, position, university, consent: true, website: "" (honeypot) }
import { clean, save, storeReady, readJson, send } from '../lib/registrations.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  if (!storeReady()) return send(res, 503, { error: 'Registration is not open yet. Please tell the facilitator.' });
  const body = await readJson(req);
  if (body.website) return send(res, 200, { ok: true }); // bot filled the hidden field: pretend success, store nothing
  const { entry, error } = clean(body);
  if (error) return send(res, 400, { error });
  try {
    await save(entry, { team: String(body.team || '').slice(0, 80) });
    return send(res, 200, { ok: true, name: entry.name });
  } catch (e) {
    console.error('register failed', e?.message);
    return send(res, 500, { error: 'Could not save right now. Please try again in a moment.' });
  }
}
