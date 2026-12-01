// Pure league logic (no network / storage) so it can be unit-tested.

export const LEAGUE = {
  cap: 5_000_000,
  rosterSize: 10,
  tradesPerHalf: 4,
  topSalary: 1_500_000,
  minSalary: 100_000,
  rankedPlayers: 150,
};

// Standard PGA Tour payout distribution (% of purse) for places 1-65.
// Used only for PROJECTED money while a tournament is in progress; once the
// event is final, ESPN's official earnings replace these numbers.
export const PAYOUT_PCT = [
  18.0, 10.9, 6.9, 4.9, 4.1, 3.625, 3.375, 3.125, 2.925, 2.725,
  2.525, 2.325, 2.125, 1.925, 1.825, 1.725, 1.625, 1.525, 1.425, 1.325,
  1.225, 1.125, 1.045, 0.965, 0.885, 0.805, 0.775, 0.745, 0.715, 0.685,
  0.655, 0.625, 0.595, 0.57, 0.545, 0.52, 0.495, 0.475, 0.455, 0.435,
  0.415, 0.395, 0.375, 0.355, 0.335, 0.315, 0.295, 0.279, 0.265, 0.257,
  0.251, 0.245, 0.241, 0.237, 0.235, 0.233, 0.231, 0.229, 0.227, 0.225,
  0.223, 0.221, 0.219, 0.217, 0.215,
];

export function placePct(place) {
  if (place < 1) return 0;
  if (place <= PAYOUT_PCT.length) return PAYOUT_PCT[place - 1];
  return Math.max(0.215 - 0.002 * (place - 65), 0.1);
}

// Salary from prior-year money-list rank: #1 = $1.5M ... #150 = $100K (straight line),
// rounded to the nearest $1,000. Anyone ranked below 150 or unranked = $100K.
export function salaryForRank(rank) {
  const { topSalary, minSalary, rankedPlayers } = LEAGUE;
  if (!rank || rank > rankedPlayers) return minSalary;
  const step = (topSalary - minSalary) / (rankedPlayers - 1);
  return Math.round((topSalary - (rank - 1) * step) / 1000) * 1000;
}

export function buildSalaries(rows) {
  // rows: [{id, name, money}]
  const sorted = rows
    .filter((r) => r.id && r.name)
    .sort((a, b) => (b.money || 0) - (a.money || 0));
  return sorted.map((r, i) => ({
    id: String(r.id),
    name: r.name,
    money: r.money || 0,
    rank: i + 1,
    salary: salaryForRank(i + 1),
  }));
}

// League payouts by place for n teams. 12 teams -> 6,5,4,3,2,1,-1,-2,-3,-4,-5,-6
export function leaguePayouts(n) {
  const half = Math.floor(n / 2);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (i < half) out.push(half - i);
    else if (n % 2 === 1 && i === half) out.push(0);
    else out.push(-(i - Math.ceil(n / 2) + 1));
  }
  return out;
}

const OUT_CODES = new Set(['CUT', 'WD', 'DQ', 'MC', 'DNS']);

function isOut(c) {
  const t = c?.status?.type || {};
  if (t.name === 'STATUS_CUT') return true;
  if (OUT_CODES.has(String(t.shortDetail || '').toUpperCase())) return true;
  return false;
}

function competitorPlayers(c) {
  // Individual events: one athlete. Team events (Zurich): roster/athletes list.
  if (c.athlete) return [{ id: String(c.athlete.id || c.id), name: c.athlete.displayName || c.athlete.fullName }];
  const list = c.roster || c.athletes || c.team?.athletes || [];
  return list
    .map((a) => a.athlete || a)
    .filter((a) => a && a.id)
    .map((a) => ({ id: String(a.id), name: a.displayName || a.fullName }));
}

// Turn an ESPN golf leaderboard event into per-golfer money (official or projected).
export function computeGolferEarnings(ev) {
  const comp = ev?.competitions?.[0] || {};
  const comps = comp.competitors || [];
  const stype = ev?.status?.type || comp?.status?.type || {};
  const state = stype.state || 'pre';
  const purse = Number(ev?.purse || ev?.tournament?.purse || 0);
  const period = Number(comp?.status?.period || ev?.status?.period || 0);

  const officialSum = comps.reduce((s, c) => s + (Number(c.earnings) || 0), 0);
  const official = state === 'post' && officialSum > 0;
  const cutMade = period >= 3 || comps.some((c) => isOut(c) && /cut/i.test(c?.status?.type?.description || ''));
  const teamEvent = comps.some((c) => !c.athlete && competitorPlayers(c).length > 1);

  // group active players by numeric position for tie-splitting
  const active = comps
    .map((c) => ({ c, pos: parseInt(c?.status?.position?.id, 10) || 0 }))
    .filter((x) => !isOut(x.c) && x.pos > 0);
  const groups = new Map();
  for (const x of active) groups.set(x.pos, (groups.get(x.pos) || 0) + 1);

  function projected(pos) {
    if (!pos || state === 'pre') return 0;
    if (!cutMade && pos > 65) return 0; // projected to miss the cut
    const n = groups.get(pos) || 1;
    let pct = 0;
    for (let p = pos; p < pos + n; p++) pct += placePct(p);
    return Math.round(((pct / n) * purse) / 100);
  }

  const golfers = [];
  for (const c of comps) {
    const players = competitorPlayers(c);
    const out = isOut(c);
    const pos = parseInt(c?.status?.position?.id, 10) || 0;
    let money = official ? Number(c.earnings) || 0 : out ? 0 : projected(pos);
    if (!official && teamEvent && players.length > 1) money = Math.round(money / players.length);
    if (official && players.length > 1 && !c.athlete) money = Math.round(money / players.length);
    const st = c.status || {};
    const score = typeof c.score === 'object' ? c.score?.displayValue : c.score;
    for (const p of players) {
      golfers.push({
        id: p.id,
        name: p.name,
        pos: out ? 999 : pos || 998,
        posDisplay: out ? String(st.type?.shortDetail || 'CUT') : st.position?.displayName || '-',
        score: score ?? '-',
        thru: st.thru ?? null,
        teeTime: st.teeTime || null,
        statusShort: st.type?.shortDetail || '',
        out,
        earnings: money,
      });
    }
  }
  golfers.sort((a, b) => a.pos - b.pos || b.earnings - a.earnings);
  return {
    id: String(ev?.id || ''),
    name: ev?.name || ev?.tournament?.displayName || '',
    state,
    detail: stype.detail || stype.description || '',
    purse,
    round: period,
    official,
    cutMade,
    golfers,
  };
}

// Rank teams for one event. teams: [{managerId, name, roster:[ids]}], money: {golferId: $}
export function scoreTeams(teams, money) {
  const scored = teams.map((t) => ({
    ...t,
    total: (t.roster || []).reduce((s, id) => s + (money[id] || 0), 0),
  }));
  scored.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const pays = leaguePayouts(scored.length);
  let i = 0;
  while (i < scored.length) {
    let j = i;
    while (j + 1 < scored.length && scored[j + 1].total === scored[i].total) j++;
    let sum = 0;
    for (let k = i; k <= j; k++) sum += pays[k];
    const avg = Math.round((sum / (j - i + 1)) * 100) / 100;
    for (let k = i; k <= j; k++) {
      scored[k].place = i + 1;
      scored[k].tied = j > i;
      scored[k].payout = avg;
    }
    i = j + 1;
  }
  return scored;
}

// ---------- schedule / halves ----------

export const lockTime = (ev) => new Date(ev.start).getTime();

export function includedEvents(config) {
  return (config.events || []).filter((e) => e.include).sort((a, b) => lockTime(a) - lockTime(b));
}

export function halfOf(config, eventId) {
  const evs = includedEvents(config);
  const ev = evs.find((e) => e.id === eventId);
  const h2 = evs.find((e) => e.id === config.half2StartEventId);
  if (!ev) return null;
  if (!h2) return 1;
  return lockTime(ev) >= lockTime(h2) ? 2 : 1;
}

export function halfEvents(config, half) {
  return includedEvents(config).filter((e) => halfOf(config, e.id) === half);
}

export function nextOpenEvent(config, now = Date.now()) {
  return includedEvents(config).find((e) => lockTime(e) > now) || null;
}

// Roster that counts for a given event, from a manager's record for that half.
// rec = {initial:[ids], setAt:ms, trades:[{out,in,at}]}
export function rosterAt(rec, lockMs) {
  if (!rec || !rec.initial || !rec.initial.length) return [];
  if (rec.setAt >= lockMs) return [];
  const roster = [...rec.initial];
  for (const t of rec.trades || []) {
    if (t.at >= lockMs) continue;
    const i = roster.indexOf(t.out);
    if (i >= 0) roster[i] = t.in;
  }
  return roster;
}

export function pendingRoster(rec) {
  return rosterAt(rec, Infinity);
}

export function rosterSalary(ids, salaryOf) {
  return ids.reduce((s, id) => s + salaryOf(id), 0);
}

export function validateRoster(ids, salaryOf) {
  const { rosterSize, cap } = LEAGUE;
  if (!Array.isArray(ids) || ids.length !== rosterSize) return `Roster must have exactly ${rosterSize} golfers.`;
  if (new Set(ids).size !== ids.length) return 'Each golfer can only be on your roster once.';
  const total = rosterSalary(ids, salaryOf);
  if (total > cap) return `Over the cap: $${total.toLocaleString()} (cap $${cap.toLocaleString()}).`;
  return null;
}
