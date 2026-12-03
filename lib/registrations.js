// Participant registrations, kept in a PRIVATE Vercel Blob store (one small JSON file per entry,
// so two people registering at the same moment never overwrite each other).
// Needs a private Blob store connected to the project (BLOB_READ_WRITE_TOKEN, or OIDC + BLOB_STORE_ID).
import { put, list, get, del } from '@vercel/blob';
import { timingSafeEqual, randomBytes } from 'node:crypto';

const PREFIX = 'registrations/';
export const FIELDS = ['name', 'email', 'position', 'university'];
const MAX = { name: 120, email: 160, position: 120, university: 160 };

export const storeReady = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

export function clean(body) {
  const out = {};
  for (const f of FIELDS) out[f] = String(body?.[f] ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX[f]);
  out.email = out.email.toLowerCase();
  const missing = FIELDS.filter((f) => !out[f]);
  if (missing.length) return { error: `Please fill in: ${missing.join(', ')}` };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(out.email)) return { error: 'Please check the email address.' };
  if (body?.consent !== true) return { error: 'Please tick the consent box.' };
  return { entry: out };
}

export async function save(entry, meta = {}) {
  const at = new Date().toISOString();
  const id = `${at.replace(/[:.]/g, '-')}-${randomBytes(4).toString('hex')}`;
  const rec = { id, submittedAt: at, ...entry, consent: true, ...meta };
  await put(`${PREFIX}${id}.json`, JSON.stringify(rec), { access: 'private', contentType: 'application/json', addRandomSuffix: false });
  return rec;
}

export async function all() {
  const blobs = [];
  let cursor;
  do {
    const page = await list({ prefix: PREFIX, cursor, limit: 1000 });
    blobs.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  const recs = await Promise.all(blobs.map(async (b) => {
    try {
      const r = await get(b.pathname, { access: 'private' });
      if (!r || r.statusCode !== 200) return null;
      return { ...JSON.parse(await new Response(r.stream).text()), pathname: b.pathname };
    } catch { return null; }
  }));
  return recs.filter(Boolean).sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
}

export async function setTeam(id, team) {
  if (!/^[\w-]+$/.test(id)) throw new Error('bad id');
  const path = `${PREFIX}${id}.json`;
  const r = await get(path, { access: 'private' });
  if (!r || r.statusCode !== 200) throw new Error('not found');
  const rec = JSON.parse(await new Response(r.stream).text());
  rec.team = String(team || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  rec.teamChangedAt = new Date().toISOString();
  await put(path, JSON.stringify(rec), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });
  return rec;
}

export async function remove(id) {
  if (!/^[\w-]+$/.test(id)) throw new Error('bad id');
  await del(`${PREFIX}${id}.json`);
}

export function isAdmin(req) {
  const want = process.env.ADMIN_PASSCODE || '';
  const got = String(req.headers['x-admin-passcode'] || '');
  if (!want || !got) return false;
  const a = Buffer.from(want), b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
}

export const send = (res, status, obj) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
};
