// Admin only (header x-admin-passcode must equal the ADMIN_PASSCODE env var).
// GET  /api/admin            -> { entries: [...] }
// POST /api/admin { delete: id } -> removes one entry
// POST /api/admin { setTeam: id, team } -> changes one person's team
import { all, remove, setTeam, isAdmin, storeReady, readJson, send } from '../lib/registrations.js';

export default async function handler(req, res) {
  if (!isAdmin(req)) {
    await new Promise((r) => setTimeout(r, 600)); // slow down passcode guessing
    return send(res, 401, { error: 'Wrong passcode' });
  }
  if (!storeReady()) return send(res, 503, { error: 'No Blob store is connected to this project yet.' });
  try {
    if (req.method === 'GET') return send(res, 200, { entries: await all() });
    if (req.method === 'POST') {
      const body = await readJson(req);
      if (body.setTeam) { const rec = await setTeam(String(body.setTeam), body.team); return send(res, 200, { ok: true, team: rec.team }); }
      if (body.delete) { await remove(String(body.delete)); return send(res, 200, { ok: true }); }
      return send(res, 400, { error: 'Nothing to do' });
    }
    return send(res, 405, { error: 'Use GET or POST' });
  } catch (e) {
    console.error('admin failed', e?.message);
    return send(res, 500, { error: 'Store error: ' + (e?.message || 'unknown') });
  }
}
