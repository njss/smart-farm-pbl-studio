// Shared team canvases in Postgres (Neon via the Vercel integration), so every device sees the same teams.
// One row per (team, phase, field): two people editing different fields never overwrite each other.
import { neon } from '@neondatabase/serverless';

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
export const dbReady = () => Boolean(url);
const sql = url ? neon(url) : null;

let ready;
export function init() {
  ready ||= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS pbl_teams (team text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`;
    await sql`CREATE TABLE IF NOT EXISTS pbl_cells (team text NOT NULL, phase text NOT NULL, field text NOT NULL, value jsonb, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (team, phase, field))`;
    await sql`CREATE INDEX IF NOT EXISTS pbl_cells_updated ON pbl_cells (updated_at)`;
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

const name = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
const key = (s) => String(s ?? '').slice(0, 40);
export const MAX_TEAMS = 200;
export const MAX_VALUE = 50_000;

export async function changes(since) {
  await init();
  const [{ now }] = await sql`SELECT now() AS now`;
  const t = since ? new Date(new Date(since).getTime() - 3000) : new Date(0); // small overlap is harmless
  const teams = await sql`SELECT team, updated_at FROM pbl_teams WHERE updated_at > ${t} ORDER BY created_at`;
  const cells = await sql`SELECT team, phase, field, value FROM pbl_cells WHERE updated_at > ${t}`;
  const all = await sql`SELECT team FROM pbl_teams ORDER BY created_at`; // full list, so deletions reach every device
  return { now, teams: teams.map((r) => r.team), all: all.map((r) => r.team), cells };
}

export async function createTeam(team) {
  await init();
  const n = name(team);
  if (!n) throw Object.assign(new Error('Team name is empty'), { status: 400 });
  const [{ c }] = await sql`SELECT count(*)::int AS c FROM pbl_teams`;
  if (c >= MAX_TEAMS) throw Object.assign(new Error('Too many teams'), { status: 400 });
  await sql`INSERT INTO pbl_teams (team) VALUES (${n}) ON CONFLICT (team) DO NOTHING`;
  return n;
}

export async function setCell(team, phase, field, value) {
  await init();
  const n = name(team);
  const v = JSON.stringify(value ?? null);
  if (!n || !phase || !field) throw Object.assign(new Error('Missing team, phase or field'), { status: 400 });
  if (v.length > MAX_VALUE) throw Object.assign(new Error('Too much text in one field'), { status: 413 });
  await sql`INSERT INTO pbl_teams (team) VALUES (${n}) ON CONFLICT (team) DO UPDATE SET updated_at = now()`;
  await sql`INSERT INTO pbl_cells (team, phase, field, value) VALUES (${n}, ${key(phase)}, ${key(field)}, ${v}::jsonb)
            ON CONFLICT (team, phase, field) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
}

export async function deleteTeam(team) {
  await init();
  const n = name(team);
  await sql`DELETE FROM pbl_cells WHERE team = ${n}`;
  await sql`DELETE FROM pbl_teams WHERE team = ${n}`;
}
