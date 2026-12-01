// ESPN public (unauthenticated) golf endpoints.
const UA = { 'User-Agent': 'Mozilla/5.0 (fantasy-golf-league)' };

async function getJSON(url) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`ESPN ${res.status} for ${url}`);
  return res.json();
}

export async function fetchLeaderboard(eventId) {
  const data = await getJSON(
    `https://site.web.api.espn.com/apis/site/v2/sports/golf/leaderboard?league=pga&event=${encodeURIComponent(eventId)}`
  );
  const ev = (data.events || []).find((e) => String(e.id) === String(eventId)) || (data.events || [])[0];
  if (!ev) throw new Error('Event not found on ESPN');
  return ev;
}

// Season schedule, e.g. season 2027 -> calendar entries.
export async function fetchSchedule(season) {
  const data = await getJSON(
    `https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard?dates=${season}0201`
  );
  const cal = data?.leagues?.[0]?.calendar || [];
  return cal.map((c) => ({ id: String(c.id), name: c.label, start: c.startDate, end: c.endDate }));
}

// Prior-year official money list: [{id, name, money}]
export async function fetchMoneyList(season) {
  const rows = [];
  for (let page = 1; page <= 5; page++) {
    const data = await getJSON(
      `https://site.web.api.espn.com/apis/common/v3/sports/golf/pga/statistics/byathlete?season=${season}&limit=200&page=${page}&sort=general.officialAmount:desc`
    );
    // Find the index of officialAmount if ESPN publishes category names; default 0.
    let idx = 0;
    const gdef = (data.categories || []).find((c) => c.name === 'general');
    if (gdef?.names) {
      const k = gdef.names.indexOf('officialAmount');
      if (k >= 0) idx = k;
    }
    for (const a of data.athletes || []) {
      const g = (a.categories || []).find((c) => c.name === 'general');
      const money = Number(g?.values?.[idx]) || 0;
      rows.push({ id: String(a.athlete?.id), name: a.athlete?.displayName, money });
    }
    const pages = data?.pagination?.pages || 1;
    if (page >= pages) break;
  }
  return rows.filter((r) => r.money > 0);
}
