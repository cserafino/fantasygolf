import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';
import {
  LEAGUE, buildSalaries, computeGolferEarnings, scoreTeams, includedEvents, halfOf,
  halfEvents, nextOpenEvent, lockTime, rosterAt, pendingRoster, rosterSalary, validateRoster, leaguePayouts,
} from '../../lib/core.mjs';
import { fetchLeaderboard, fetchSchedule, fetchMoneyList } from '../../lib/espn.mjs';

export const config = { path: '/api/*' };

const SEASON = Number(process.env.SEASON || 2027);
const db = () => getStore({ name: 'golf-league', consistency: 'strong' });

// ---------- helpers ----------
const json = (body, status = 200, cacheSecs = 0) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      ...(cacheSecs
        ? { 'netlify-cdn-cache-control': `public, s-maxage=${cacheSecs}, stale-while-revalidate=30`, 'netlify-vary': 'query' }
        : {}),
    },
  });
const err = (msg, status = 400) => json({ error: msg }, status);

const hashPin = (salt, pin) => crypto.createHash('sha256').update(`${salt}:${pin}`).digest('hex');
const newId = () => crypto.randomBytes(5).toString('hex');

async function getConfig(store) {
  let cfg = await store.get('config', { type: 'json' });
  if (!cfg) {
    const events = await fetchSchedule(SEASON);
    cfg = { season: SEASON, events: defaultInclude(events), half2StartEventId: null };
    await store.setJSON('config', cfg);
  }
  return cfg;
}

function defaultInclude(events) {
  const startIdx = events.findIndex((e) => /american express/i.test(e.name));
  const endIdx = events.findIndex((e) => /tour championship/i.test(e.name));
  // One event per week: ESPN lists the main event first; opposite-field events that share its week are left out.
  const weeks = new Set();
  return events.map((e, i) => {
    let include = (startIdx < 0 || i >= startIdx) && (endIdx < 0 || i <= endIdx) && !/ryder cup|presidents cup/i.test(e.name);
    if (include) {
      const wk = weekKey(e);
      if (weeks.has(wk)) include = false;
      else weeks.add(wk);
    }
    return { ...e, include };
  });
}

const weekKey = (e) => Math.floor((new Date(e.start).getTime() - 3 * 864e5) / (7 * 864e5)); // Mon-Sun weeks

async function getSalaries(store) {
  return (await store.get('salaries', { type: 'json' })) || { players: [], extras: [], locked: false };
}

function salaryLookup(sal) {
  const map = new Map();
  for (const p of sal.players) map.set(p.id, p);
  for (const p of sal.extras || []) if (!map.has(p.id)) map.set(p.id, { ...p, rank: null, salary: LEAGUE.minSalary });
  return {
    map,
    salaryOf: (id) => map.get(String(id))?.salary ?? LEAGUE.minSalary,
    nameOf: (id) => map.get(String(id))?.name,
  };
}

const getManagers = async (store) => (await store.get('managers', { type: 'json' })) || [];
const getRoster = async (store, mid) => (await store.get(`rosters/${mid}`, { type: 'json' })) || { halves: {} };

async function auth(store, body) {
  const managers = await getManagers(store);
  const m = managers.find((x) => x.id === body.managerId);
  if (!m || hashPin(m.salt, String(body.pin || '')) !== m.hash) return null;
  return m;
}

async function eventMoney(store, ev) {
  // Final results are cached forever; live ones are pulled fresh.
  const cached = await store.get(`results/${ev.id}`, { type: 'json' });
  if (cached) return cached;
  const live = computeGolferEarnings(await fetchLeaderboard(ev.id));
  if (live.official) await store.setJSON(`results/${ev.id}`, live);
  return live;
}

async function teamsForEvent(store, cfg, ev, managers) {
  const half = halfOf(cfg, ev.id);
  const lock = lockTime(ev);
  const recs = await Promise.all(managers.map((m) => getRoster(store, m.id)));
  return managers.map((m, i) => ({
    managerId: m.id,
    name: m.name,
    roster: rosterAt(recs[i].halves?.[half], lock),
  }));
}

function currentHalfInfo(cfg, now = Date.now()) {
  const next = nextOpenEvent(cfg, now);
  if (!next) return null;
  const half = halfOf(cfg, next.id);
  const first = halfEvents(cfg, half)[0];
  return { half, next, first, halfLocked: lockTime(first) <= now };
}

// ---------- routes ----------
export default async (req) => {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api\//, '').replace(/\/$/, '');
  const store = db();
  try {
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
    switch (route) {
      case 'bootstrap': return bootstrap(store);
      case 'players': return players(store);
      case 'live': return live(store, url.searchParams.get('event'));
      case 'standings': return standings(store);
      case 'me': return me(store, body);
      case 'roster': return setRoster(store, body);
      case 'trade': return trade(store, body);
      case 'undo-trade': return undoTrade(store, body);
      case 'pin': return changePin(store, body);
      case 'admin': return admin(store, body);
      default: return err('Not found', 404);
    }
  } catch (e) {
    console.error(e);
    return err(e.message || 'Server error', 500);
  }
};

async function bootstrap(store) {
  const [cfg, managers, sal] = await Promise.all([getConfig(store), getManagers(store), getSalaries(store)]);
  const info = currentHalfInfo(cfg);
  return json({
    league: LEAGUE,
    payouts: leaguePayouts(Math.max(managers.length, 2)),
    season: cfg.season,
    events: includedEvents(cfg).map((e) => ({ ...e, half: halfOf(cfg, e.id), locked: lockTime(e) <= Date.now() })),
    half2StartEventId: cfg.half2StartEventId,
    managers: managers.map((m) => ({ id: m.id, name: m.name })),
    salariesReady: sal.players.length > 0,
    current: info && { half: info.half, nextEventId: info.next.id, halfLocked: info.halfLocked },
    now: Date.now(),
  });
}

async function players(store) {
  const [cfg, sal] = await Promise.all([getConfig(store), getSalaries(store)]);
  const { map } = salaryLookup(sal);
  // Also add anyone in the next event's field who isn't on the money list ($100K).
  const next = nextOpenEvent(cfg);
  if (next) {
    try {
      const ev = await fetchLeaderboard(next.id);
      for (const c of ev?.competitions?.[0]?.competitors || []) {
        const id = String(c.athlete?.id || c.id);
        if (c.athlete && !map.has(id))
          map.set(id, { id, name: c.athlete.displayName, rank: null, money: 0, salary: LEAGUE.minSalary });
      }
    } catch { /* field not posted yet */ }
  }
  const list = [...map.values()].sort((a, b) => b.salary - a.salary || a.name.localeCompare(b.name));
  return json({ players: list }, 200, 300);
}

async function live(store, eventId) {
  const [cfg, managers, sal] = await Promise.all([getConfig(store), getManagers(store), getSalaries(store)]);
  const evs = includedEvents(cfg);
  const now = Date.now();
  let ev = evs.find((e) => e.id === eventId);
  if (!ev) {
    // default: most recently started event (or the first one if season hasn't begun)
    const started = evs.filter((e) => lockTime(e) <= now);
    const inWeek = started.filter((e) => new Date(e.end).getTime() + 36e5 * 30 >= now);
    ev = inWeek[0] || started[started.length - 1] || evs[0];
  }
  if (!ev) return err('No events configured');
  const result = await eventMoney(store, ev);
  const money = Object.fromEntries(result.golfers.map((g) => [g.id, g.earnings]));
  const locked = lockTime(ev) <= now;
  const { nameOf } = salaryLookup(sal);
  let teams = [];
  if (locked) {
    const raw = await teamsForEvent(store, cfg, ev, managers);
    const golferById = Object.fromEntries(result.golfers.map((g) => [g.id, g]));
    teams = scoreTeams(raw, money).map((t) => ({
      ...t,
      golfers: t.roster
        .map((id) => golferById[id] || { id, name: nameOf(id) || id, posDisplay: 'DNP', score: '-', earnings: 0, pos: 1000 })
        .sort((a, b) => b.earnings - a.earnings || a.pos - b.pos),
    }));
  }
  const owners = {};
  for (const t of teams) for (const id of t.roster) (owners[id] ||= []).push(t.name);
  return json(
    {
      event: { ...ev, half: halfOf(cfg, ev.id), locked },
      tournament: { ...result, golfers: undefined },
      golfers: result.golfers.map((g) => ({ ...g, owners: owners[g.id] || [] })),
      teams,
    },
    200,
    result.official ? 600 : 60
  );
}

async function standings(store) {
  const [cfg, managers] = await Promise.all([getConfig(store), getManagers(store)]);
  const now = Date.now();
  const started = includedEvents(cfg).filter((e) => lockTime(e) <= now);
  const totals = Object.fromEntries(
    managers.map((m) => [m.id, { managerId: m.id, name: m.name, dollars: 0, h1: 0, h2: 0, earnings: 0, wins: 0, events: 0 }])
  );
  const events = [];
  // modest concurrency so first load doesn't hammer ESPN
  for (let i = 0; i < started.length; i += 6) {
    const chunk = started.slice(i, i + 6);
    const res = await Promise.all(
      chunk.map(async (ev) => {
        try {
          const r = await eventMoney(store, ev);
          const money = Object.fromEntries(r.golfers.map((g) => [g.id, g.earnings]));
          const teams = scoreTeams(await teamsForEvent(store, cfg, ev, managers), money);
          return { ev, r, teams };
        } catch (e) {
          return { ev, error: e.message };
        }
      })
    );
    for (const { ev, r, teams, error } of res) {
      const half = halfOf(cfg, ev.id);
      if (error) { events.push({ id: ev.id, name: ev.name, half, error }); continue; }
      const final = r.official;
      events.push({
        id: ev.id, name: ev.name, half, start: ev.start, final, state: r.state,
        results: teams.map((t) => ({ managerId: t.managerId, total: t.total, place: t.place, payout: t.payout })),
      });
      if (!final) continue; // live weeks show on the board but don't count until official
      for (const t of teams) {
        const s = totals[t.managerId];
        if (!s) continue;
        s.dollars += t.payout; s.earnings += t.total; s.events += 1;
        if (half === 2) s.h2 += t.payout; else s.h1 += t.payout;
        if (t.place === 1) s.wins += 1;
      }
    }
  }
  const table = Object.values(totals).sort((a, b) => b.dollars - a.dollars || b.earnings - a.earnings);
  return json({ events, table }, 200, 60);
}

// ---------- manager actions ----------
async function me(store, body) {
  const m = await auth(store, body);
  if (!m) return err('Wrong name or PIN', 401);
  const [cfg, sal] = await Promise.all([getConfig(store), getSalaries(store)]);
  const rec = await getRoster(store, m.id);
  const info = currentHalfInfo(cfg);
  const { salaryOf, nameOf } = salaryLookup(sal);
  const describe = (ids) => ids.map((id) => ({ id, name: nameOf(id) || id, salary: salaryOf(id) }));
  const out = { name: m.name, managerId: m.id, seasonOver: !info };
  if (info) {
    const h = rec.halves?.[info.half] || null;
    const pending = pendingRoster(h);
    const lastLocked = includedEvents(cfg).filter((e) => lockTime(e) <= Date.now()).pop();
    const lastLockMs = lastLocked ? lockTime(lastLocked) : 0;
    Object.assign(out, {
      half: info.half,
      nextEvent: info.next,
      halfFirstEvent: info.first,
      halfLocked: info.halfLocked,
      canSetRoster: !info.halfLocked || !h?.initial?.length,
      roster: describe(pending),
      rosterSalary: rosterSalary(pending, salaryOf),
      trades: (h?.trades || []).map((t) => ({
        ...t, outName: nameOf(t.out) || t.out, inName: nameOf(t.in) || t.in, pending: t.at > lastLockMs,
      })),
      tradesLeft: LEAGUE.tradesPerHalf - (h?.trades?.length || 0),
    });
  }
  return json(out);
}

async function setRoster(store, body) {
  const m = await auth(store, body);
  if (!m) return err('Wrong name or PIN', 401);
  const [cfg, sal] = await Promise.all([getConfig(store), getSalaries(store)]);
  const info = currentHalfInfo(cfg);
  if (!info) return err('The season is over.');
  const rec = await getRoster(store, m.id);
  const h = rec.halves?.[info.half];
  if (info.halfLocked && h?.initial?.length) return err('Rosters are locked for this half. Use trades instead.');
  const ids = (body.players || []).map(String);
  const { salaryOf, map } = salaryLookup(sal);
  for (const id of ids.filter((x) => !map.has(x))) {
    if (!(await isInPool(store, cfg, id))) return err(`Unknown golfer ${id}`);
    await rememberExtra(store, id, body.names?.[id] || id);
  }
  const problem = validateRoster(ids, salaryOf);
  if (problem) return err(problem);
  rec.halves ||= {};
  rec.halves[info.half] = { initial: ids, setAt: Date.now(), trades: [] };
  await store.setJSON(`rosters/${m.id}`, rec);
  return me(store, body);
}

async function isInPool(store, cfg, id) {
  const next = nextOpenEvent(cfg);
  if (!next) return false;
  try {
    const ev = await fetchLeaderboard(next.id);
    return (ev?.competitions?.[0]?.competitors || []).some((c) => String(c.athlete?.id || c.id) === String(id));
  } catch { return false; }
}

async function rememberExtra(store, id, name) {
  const sal = await getSalaries(store);
  if (sal.players.some((p) => p.id === id) || (sal.extras || []).some((p) => p.id === id)) return;
  sal.extras = [...(sal.extras || []), { id, name, money: 0 }];
  await store.setJSON('salaries', sal);
}

async function trade(store, body) {
  const m = await auth(store, body);
  if (!m) return err('Wrong name or PIN', 401);
  const [cfg, sal] = await Promise.all([getConfig(store), getSalaries(store)]);
  const info = currentHalfInfo(cfg);
  if (!info) return err('The season is over.');
  if (!info.halfLocked) return err('Rosters are still open for this half — just edit your roster, no trade needed.');
  const rec = await getRoster(store, m.id);
  const h = rec.halves?.[info.half];
  if (!h?.initial?.length) return err('Set your roster first.');
  if ((h.trades || []).length >= LEAGUE.tradesPerHalf) return err(`You've used all ${LEAGUE.tradesPerHalf} trades this half.`);
  const outId = String(body.out), inId = String(body.in);
  const current = pendingRoster(h);
  if (!current.includes(outId)) return err('That golfer is not on your roster.');
  if (current.includes(inId)) return err('That golfer is already on your roster.');
  const { salaryOf, map } = salaryLookup(sal);
  if (!map.has(inId)) {
    if (!(await isInPool(store, cfg, inId))) return err('Unknown golfer.');
    await rememberExtra(store, inId, body.inName || inId);
  }
  const after = current.map((id) => (id === outId ? inId : id));
  const problem = validateRoster(after, salaryOf);
  if (problem) return err(problem);
  h.trades = [...(h.trades || []), { out: outId, in: inId, at: Date.now() }];
  await store.setJSON(`rosters/${m.id}`, rec);
  return me(store, body);
}

async function undoTrade(store, body) {
  const m = await auth(store, body);
  if (!m) return err('Wrong name or PIN', 401);
  const cfg = await getConfig(store);
  const info = currentHalfInfo(cfg);
  if (!info) return err('The season is over.');
  const rec = await getRoster(store, m.id);
  const h = rec.halves?.[info.half];
  const last = h?.trades?.[h.trades.length - 1];
  const lastLocked = includedEvents(cfg).filter((e) => lockTime(e) <= Date.now()).pop();
  if (!last) return err('No trades to undo.');
  if (lastLocked && last.at <= lockTime(lastLocked)) return err('That trade has already taken effect.');
  h.trades.pop();
  await store.setJSON(`rosters/${m.id}`, rec);
  return me(store, body);
}

async function changePin(store, body) {
  const m = await auth(store, body);
  if (!m) return err('Wrong name or PIN', 401);
  const pin = String(body.newPin || '');
  if (!/^\d{4,8}$/.test(pin)) return err('PIN must be 4–8 digits.');
  const managers = await getManagers(store);
  const x = managers.find((y) => y.id === m.id);
  x.salt = newId();
  x.hash = hashPin(x.salt, pin);
  await store.setJSON('managers', managers);
  return json({ ok: true });
}

// ---------- commissioner ----------
async function admin(store, body) {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return err('ADMIN_PASSWORD is not set in Netlify environment variables.', 500);
  if (body.password !== pw) return err('Wrong commissioner password', 401);
  const a = body.action;

  if (a === 'status') {
    const [cfg, managers, sal] = await Promise.all([getConfig(store), getManagers(store), getSalaries(store)]);
    const rosters = {};
    for (const m of managers) rosters[m.id] = await getRoster(store, m.id);
    return json({
      config: cfg,
      managers: managers.map((m) => ({ id: m.id, name: m.name })),
      salaries: sal,
      rosters,
    });
  }
  if (a === 'generateSalaries') {
    const sal = await getSalaries(store);
    if (sal.locked && !body.force) return err('Salaries are locked. Unlock first if you really want to rebuild them.');
    const season = Number(body.season || SEASON - 1);
    const rows = await fetchMoneyList(season);
    if (rows.length < 150) return err(`Only found ${rows.length} golfers on the ${season} money list.`);
    const next = { players: buildSalaries(rows), extras: sal.extras || [], fromSeason: season, generatedAt: Date.now(), locked: false };
    await store.setJSON('salaries', next);
    return json({ ok: true, count: next.players.length });
  }
  if (a === 'lockSalaries') {
    const sal = await getSalaries(store);
    sal.locked = !!body.locked;
    await store.setJSON('salaries', sal);
    return json({ ok: true });
  }
  if (a === 'setSalary') {
    const sal = await getSalaries(store);
    const p = sal.players.find((x) => x.id === String(body.id));
    if (!p) return err('Golfer not found');
    p.salary = Math.round(Number(body.salary));
    await store.setJSON('salaries', sal);
    return json({ ok: true });
  }
  if (a === 'loadSchedule') {
    const cfg = await getConfig(store);
    const fresh = defaultInclude(await fetchSchedule(Number(body.season || cfg.season)));
    const prev = Object.fromEntries((cfg.events || []).map((e) => [e.id, e]));
    cfg.events = fresh.map((e) => (prev[e.id] ? { ...e, include: prev[e.id].include } : e));
    await store.setJSON('config', cfg);
    return json({ ok: true });
  }
  if (a === 'setConfig') {
    const cfg = await getConfig(store);
    if ('half2StartEventId' in body) cfg.half2StartEventId = body.half2StartEventId || null;
    if (body.include) {
      for (const [id, on] of Object.entries(body.include)) {
        const ev = cfg.events.find((e) => e.id === id);
        if (!ev) continue;
        ev.include = !!on;
        // Checking one event in a two-event week un-checks the other one.
        if (on) for (const o of cfg.events) if (o.id !== id && weekKey(o) === weekKey(ev)) o.include = false;
      }
    }
    await store.setJSON('config', cfg);
    return json({ ok: true });
  }
  if (a === 'addManager') {
    const name = String(body.name || '').trim();
    const pin = String(body.pin || '');
    if (!name) return err('Name required');
    if (!/^\d{4,8}$/.test(pin)) return err('PIN must be 4–8 digits.');
    const managers = await getManagers(store);
    if (managers.some((m) => m.name.toLowerCase() === name.toLowerCase())) return err('That name already exists');
    const salt = newId();
    managers.push({ id: newId(), name, salt, hash: hashPin(salt, pin) });
    await store.setJSON('managers', managers);
    return json({ ok: true });
  }
  if (a === 'renameManager' || a === 'resetPin' || a === 'removeManager') {
    const managers = await getManagers(store);
    const m = managers.find((x) => x.id === body.managerId);
    if (!m) return err('Manager not found');
    if (a === 'renameManager') m.name = String(body.name || m.name).trim();
    if (a === 'resetPin') {
      if (!/^\d{4,8}$/.test(String(body.pin || ''))) return err('PIN must be 4–8 digits.');
      m.salt = newId(); m.hash = hashPin(m.salt, String(body.pin));
    }
    const list = a === 'removeManager' ? managers.filter((x) => x.id !== m.id) : managers;
    await store.setJSON('managers', list);
    if (a === 'removeManager') await store.delete(`rosters/${m.id}`);
    return json({ ok: true });
  }
  if (a === 'overrideRoster') {
    // Commissioner fix: replace a manager's starting roster for a half (applies to every event in that half).
    const [cfg, sal] = await Promise.all([getConfig(store), getSalaries(store)]);
    const half = Number(body.half);
    const first = halfEvents(cfg, half)[0];
    if (!first) return err('No events in that half');
    const ids = (body.players || []).map(String);
    const problem = validateRoster(ids, salaryLookup(sal).salaryOf);
    if (problem && !body.ignoreCap) return err(problem);
    const rec = await getRoster(store, body.managerId);
    rec.halves ||= {};
    const old = rec.halves[half] || {};
    rec.halves[half] = { initial: ids, setAt: lockTime(first) - 1, trades: body.keepTrades ? old.trades || [] : [] };
    await store.setJSON(`rosters/${body.managerId}`, rec);
    return json({ ok: true });
  }
  if (a === 'deleteTrade') {
    const rec = await getRoster(store, body.managerId);
    const h = rec.halves?.[Number(body.half)];
    if (!h?.trades?.[body.index]) return err('Trade not found');
    h.trades.splice(body.index, 1);
    await store.setJSON(`rosters/${body.managerId}`, rec);
    return json({ ok: true });
  }
  if (a === 'addGolfer') {
    if (!body.id || !body.name) return err('ESPN id and name required');
    await rememberExtra(store, String(body.id), String(body.name));
    return json({ ok: true });
  }
  if (a === 'clearResult') {
    await store.delete(`results/${body.eventId}`);
    return json({ ok: true });
  }
  return err('Unknown action');
}
