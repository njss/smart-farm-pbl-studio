// GET  /api/teams?since=ISO                      -> { now, teams: [names], cells: [{team, phase, field, value}] }
// POST /api/teams { action: "create", team }      -> adds a team
// POST /api/teams { action: "set", team, phase, field, value } -> saves one canvas field
// POST /api/teams { action: "delete", team } + header x-admin-passcode -> removes a team (facilitator)
import { dbReady, changes, createTeam, setCell, deleteTeam } from '../lib/teams.js';
import { readJson, send, isAdmin } from '../lib/registrations.js';

export default async function handler(req, res) {
  if (!dbReady()) return send(res, 503, { error: 'No shared database connected; saving on this device only.' });
  try {
    if (req.method === 'GET') {
      const since = new URL(req.url, 'http://x').searchParams.get('since');
      return send(res, 200, await changes(since && !isNaN(Date.parse(since)) ? since : null));
    }
    if (req.method === 'POST') {
      const b = await readJson(req);
      if (b.action === 'create') return send(res, 200, { ok: true, team: await createTeam(b.team) });
      if (b.action === 'set') { await setCell(b.team, b.phase, b.field, b.value); return send(res, 200, { ok: true }); }
      if (b.action === 'delete') {
        if (!isAdmin(req)) return send(res, 401, { error: 'Wrong passcode' });
        await deleteTeam(b.team); return send(res, 200, { ok: true });
      }
      return send(res, 400, { error: 'Unknown action' });
    }
    return send(res, 405, { error: 'Use GET or POST' });
  } catch (e) {
    console.error('teams failed', e?.message);
    return send(res, e.status || 500, { error: e.status ? e.message : 'Database error, please try again.' });
  }
}
