// ---------- shared ----------
const LEAGUE_NAME = 'Fantasy Golf League';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '$' + Math.round(n || 0).toLocaleString();
const shortMoney = (n) => (n >= 1e6 ? '$' + (n / 1e6).toFixed(n % 1e6 ? 2 : 1).replace(/\.?0+$/, '') + 'M' : '$' + Math.round(n / 1000) + 'K');
const pay = (n) => {
  const v = Math.round(n * 100) / 100;
  const s = Number.isInteger(v) ? Math.abs(v) : Math.abs(v).toFixed(2);
  return `<span class="pay ${v > 0 ? 'plus' : v < 0 ? 'minus' : ''}">${v > 0 ? '+' : v < 0 ? '−' : ''}$${s}</span>`;
};
const when = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const dateShort = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

async function api(path, body) {
  const res = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({ error: 'Bad response' }));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}
function header(active) {
  const links = [['index.html', 'Live'], ['standings.html', 'Standings'], ['team.html', 'My Team'], ['rules.html', 'Rules']];
  document.body.insertAdjacentHTML('afterbegin', `
    <header class="site"><div class="wrap">
      <a class="brand" href="index.html"><span class="flag"></span>${LEAGUE_NAME}</a>
      <nav class="tabs">${links.map(([h, l]) => `<a href="${h}" class="${active === h ? 'active' : ''}">${l}</a>`).join('')}</nav>
    </div></header>`);
  document.body.insertAdjacentHTML('beforeend', `<footer>Live data from ESPN · projected money uses the standard PGA Tour payout table until official earnings post · <a href="admin.html">Commissioner</a></footer>`);
}
const me = () => { try { return JSON.parse(localStorage.getItem('golfMe') || 'null'); } catch { return null; } };

// ---------- LIVE ----------
async function pageLive() {
  header('index.html');
  const main = $('main');
  let boot;
  try { boot = await api('bootstrap'); } catch (e) { main.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; return; }
  const sel = new URLSearchParams(location.search).get('event');
  let timer = null, view = 'teams';

  async function load(eventId) {
    clearTimeout(timer);
    let d;
    try { d = await api('live' + (eventId ? `?event=${eventId}` : '')); }
    catch (e) { main.innerHTML = `<div class="notice bad">Couldn't load the leaderboard: ${esc(e.message)}</div>`; return; }
    render(d);
    if (d.tournament.state === 'in' || (d.tournament.state === 'post' && !d.tournament.official)) timer = setTimeout(() => load(d.event.id), 60_000);
  }

  function render(d) {
    const t = d.tournament, ev = d.event;
    const mine = me()?.managerId;
    const status = t.state === 'in' ? '<span class="badge live">Live</span>' : t.state === 'post' ? (t.official ? '<span class="badge final">Final</span>' : '<span class="badge proj">Final · money pending</span>') : '<span class="badge proj">Upcoming</span>';
    const options = boot.events.map((e) => `<option value="${e.id}" ${e.id === ev.id ? 'selected' : ''}>${dateShort(e.start)} · ${esc(e.name)}${e.half === 2 ? ' (H2)' : ''}</option>`).join('');
    const leader = d.teams[0];
    main.innerHTML = `
      <div class="card hero">
        <div class="row"><select id="evsel" style="max-width:100%">${options}</select></div>
        <h1 style="margin-top:12px">${esc(t.name || ev.name)}</h1>
        <div class="meta">${status}<span>${esc(t.detail || '')}</span>${t.purse ? `<span>Purse ${money(t.purse)}</span>` : ''}<span>Half ${ev.half}</span>
          ${!t.official && t.state !== 'pre' ? '<span class="badge proj">Projected $</span>' : ''}</div>
        ${leader ? `<div class="kpis" style="margin-top:14px">
          <div class="kpi"><div class="l">Leader</div><div class="v">${esc(leader.name)}</div></div>
          <div class="kpi"><div class="l">Leader's money</div><div class="v">${money(leader.total)}</div></div>
          <div class="kpi"><div class="l">Updated</div><div class="v">${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div></div>
        </div>` : ''}
      </div>
      <div class="row" style="margin-bottom:12px"><div class="seg"><button data-v="teams" class="${view === 'teams' ? 'on' : ''}">League</button><button data-v="field" class="${view === 'field' ? 'on' : ''}">Tournament leaderboard</button></div><div class="spacer"></div>
        ${t.state === 'in' ? '<span class="small muted">Auto-refreshes every minute</span>' : ''}</div>
      <div id="view"></div>`;
    $('#evsel').onchange = (e) => { history.replaceState(null, '', '?event=' + e.target.value); load(e.target.value); };
    $$('.seg button').forEach((b) => (b.onclick = () => { view = b.dataset.v; render(d); }));
    const box = $('#view');
    if (view === 'teams') {
      if (!ev.locked) {
        box.innerHTML = `<div class="card"><h2>Picks are hidden until lock</h2><p class="muted">Rosters lock ${when(ev.start)}. Make your picks or trades on <a href="team.html">My Team</a>.</p></div>`;
        return;
      }
      if (!d.teams.length) { box.innerHTML = '<div class="card muted">No teams yet.</div>'; return; }
      box.innerHTML = `<div class="card scroll"><table>
        <thead><tr><th>Pl</th><th>Team</th><th class="num">Prize money</th><th class="num">League $</th><th class="num hide-sm">Golfers left</th><th class="hide-sm"></th></tr></thead>
        <tbody>${d.teams.map((tm, i) => {
          const alive = tm.golfers.filter((g) => !g.out && g.posDisplay !== 'DNP').length;
          return `<tr class="team ${tm.managerId === mine ? 'me-row' : ''}" data-i="${i}">
            <td><span class="place ${tm.place === 1 ? 'p1' : ''}">${tm.tied ? 'T' : ''}${tm.place}</span></td>
            <td class="name">${esc(tm.name)}${tm.roster.length < 10 ? ' <span class="badge grey">no roster</span>' : ''}</td>
            <td class="num"><b>${money(tm.total)}</b></td><td class="num">${pay(tm.payout)}</td>
            <td class="num hide-sm">${alive}/${tm.roster.length}</td><td class="hide-sm">▾</td></tr>
            <tr class="detail hidden" data-d="${i}"><td colspan="6"><table>${tm.golfers.map((g) => `
              <tr class="${g.out || g.posDisplay === 'DNP' ? 'cut' : ''}"><td style="width:60px">${esc(g.posDisplay)}</td><td>${esc(g.name)}</td>
              <td class="num ${String(g.score).startsWith('-') ? 'under' : ''}">${esc(g.score)}</td><td class="num hide-sm">${thru(g)}</td><td class="num">${money(g.earnings)}</td></tr>`).join('')}
            </table></td></tr>`;
        }).join('')}</tbody></table></div>`;
      $$('tr.team', box).forEach((r) => (r.onclick = () => $(`tr[data-d="${r.dataset.i}"]`, box).classList.toggle('hidden')));
      const myRow = $('tr.me-row', box);
      if (myRow) myRow.click();
    } else {
      box.innerHTML = `<div class="card scroll"><table>
        <thead><tr><th>Pos</th><th>Golfer</th><th class="num">To par</th><th class="num">Thru</th><th class="num">${t.official ? 'Earnings' : 'Proj. $'}</th><th>Owned by</th></tr></thead>
        <tbody>${d.golfers.map((g) => `<tr class="${g.out ? 'cut' : ''}"><td>${esc(g.posDisplay)}</td><td><b>${esc(g.name)}</b></td>
          <td class="num ${String(g.score).startsWith('-') ? 'under' : ''}">${esc(g.score)}</td><td class="num">${thru(g)}</td>
          <td class="num">${g.earnings ? money(g.earnings) : '–'}</td><td class="owners">${g.owners.length ? `<b>${g.owners.length}</b> · ${g.owners.map(esc).join(', ')}` : ''}</td></tr>`).join('')}
        </tbody></table></div>`;
    }
  }
  function thru(g) {
    if (g.out) return '';
    if (g.thru === 18) return 'F';
    if (g.thru > 0) return g.thru;
    if (g.teeTime) return new Date(g.teeTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return esc(g.statusShort || '');
  }
  load(sel);
}

// ---------- STANDINGS ----------
async function pageStandings() {
  header('standings.html');
  const main = $('main');
  main.innerHTML = '<div class="card muted">Loading standings…</div>';
  let d, boot;
  try { [d, boot] = await Promise.all([api('standings'), api('bootstrap')]); }
  catch (e) { main.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; return; }
  let scope = 'season';
  const mine = me()?.managerId;
  const names = Object.fromEntries(boot.managers.map((m) => [m.id, m.name]));
  function render() {
    const key = scope === 'season' ? 'dollars' : scope;
    const evs = d.events.filter((e) => scope === 'season' || e.half === (scope === 'h1' ? 1 : 2));
    const rows = [...d.table].sort((a, b) => b[key] - a[key] || b.earnings - a.earnings);
    main.innerHTML = `
      <div class="row" style="margin-bottom:14px"><h1 style="margin:0">Standings</h1><div class="spacer"></div>
        <div class="seg">${[['season', 'Season'], ['h1', 'Half 1'], ['h2', 'Half 2']].map(([k, l]) => `<button data-k="${k}" class="${scope === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="card scroll"><table><thead><tr><th>#</th><th>Team</th><th class="num">League $</th><th class="num">Wins</th><th class="num">Season prize money</th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr class="${r.managerId === mine ? 'me-row' : ''}"><td><span class="place ${i === 0 ? 'p1' : ''}">${i + 1}</span></td><td><b>${esc(r.name)}</b></td>
        <td class="num">${pay(r[key])}</td><td class="num">${r.wins}</td><td class="num">${money(r.earnings)}</td></tr>`).join('')}</tbody></table>
      ${!d.events.length ? '<p class="muted">No tournaments have started yet.</p>' : ''}</div>
      ${evs.length ? `<h2>Week by week</h2><div class="card scroll"><table>
        <thead><tr><th>Team</th>${evs.map((e) => `<th class="num" title="${esc(e.name)}"><a href="index.html?event=${e.id}">${esc(e.name.replace(/ (pres\.|presented|by).*$/i, '').slice(0, 16))}</a>${e.final ? '' : ' <span class="badge live">live</span>'}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((r) => `<tr class="${r.managerId === mine ? 'me-row' : ''}"><td><b>${esc(r.name)}</b></td>${evs.map((e) => {
          const x = (e.results || []).find((y) => y.managerId === r.managerId);
          return `<td class="num" title="${x ? money(x.total) : ''}">${x ? pay(x.payout) : '–'}</td>`;
        }).join('')}</tr>`).join('')}</tbody></table>
        <p class="small muted">Hover a cell to see that team's prize money for the week. Live weeks don't count toward totals until the money is official.</p></div>` : ''}`;
    $$('.seg button').forEach((b) => (b.onclick = () => { scope = b.dataset.k; render(); }));
  }
  render();
}

// ---------- MY TEAM ----------
async function pageTeam() {
  header('team.html');
  const main = $('main');
  const boot = await api('bootstrap').catch((e) => ({ error: e.message }));
  if (boot.error) { main.innerHTML = `<div class="notice bad">${esc(boot.error)}</div>`; return; }
  let creds = me();
  let state, pool = [], draft = null, tradeOut = null, q = '';
  if (!creds) return login();

  function login(msg) {
    main.innerHTML = `<div class="card" style="max-width:420px;margin:30px auto">
      <h2>Sign in</h2>${msg ? `<div class="notice bad">${esc(msg)}</div>` : ''}
      ${boot.managers.length ? `<p class="muted small">Pick your name and enter the PIN the commissioner gave you.</p>
      <div style="display:grid;gap:10px"><select id="mid">${boot.managers.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select>
      <input id="pin" type="password" inputmode="numeric" placeholder="PIN"><button id="go">Sign in</button></div>`
      : '<p class="muted">The commissioner hasn\'t added any teams yet.</p>'}</div>`;
    const go = $('#go');
    if (!go) return;
    const submit = async () => {
      creds = { managerId: $('#mid').value, pin: $('#pin').value };
      try { state = await api('me', creds); localStorage.setItem('golfMe', JSON.stringify(creds)); start(); }
      catch (e) { localStorage.removeItem('golfMe'); login(e.message); }
    };
    go.onclick = submit;
    $('#pin').onkeydown = (e) => { if (e.key === 'Enter') submit(); };
  }

  async function start() {
    try {
      [state, pool] = await Promise.all([state ? Promise.resolve(state) : api('me', creds), api('players').then((r) => r.players)]);
    } catch (e) { localStorage.removeItem('golfMe'); return login(e.message); }
    draft = state.canSetRoster ? state.roster.map((p) => p.id) : null;
    render();
  }
  function byId() { return Object.fromEntries(pool.map((p) => [p.id, p])); }
  function salaryOf(id) { return byId()[id]?.salary ?? (state.roster.find((p) => p.id === id)?.salary || 100000); }
  function nameOf(id) { return byId()[id]?.name ?? state.roster.find((p) => p.id === id)?.name ?? id; }

  function capBar(total) {
    const cap = boot.league.cap;
    return `<div class="row small"><b>${money(total)}</b><span class="muted">of ${money(cap)} cap</span><div class="spacer"></div>
      <span class="${total > cap ? 'pay minus' : 'muted'}">${total > cap ? 'Over by ' + money(total - cap) : money(cap - total) + ' left'}</span></div>
      <div class="cap ${total > cap ? 'over' : ''}" style="margin-top:6px"><div style="width:${Math.min(100, (total / cap) * 100)}%"></div></div>`;
  }

  function playerList(filterFn, actionLabel, onPick) {
    const ql = q.toLowerCase();
    const list = pool.filter((p) => !ql || p.name.toLowerCase().includes(ql)).slice(0, 400);
    return `<input id="q" placeholder="Search golfers…" value="${esc(q)}" style="width:100%;margin-bottom:10px">
      <div class="plist">${list.map((p) => {
        const ok = filterFn(p);
        return `<div class="p ${ok ? '' : 'disabled'}"><span class="rk">${p.rank ? '#' + p.rank : '—'}</span><span class="nm">${esc(p.name)}</span>
          <span class="sal">${shortMoney(p.salary)}</span><button class="sm ghost" data-pick="${p.id}" ${ok ? '' : 'disabled'}>${actionLabel}</button></div>`;
      }).join('') || '<div class="p muted">No golfers match.</div>'}</div>`;
    // onPick wired by caller
  }
  function wireList(onPick) {
    const qi = $('#q');
    qi.oninput = () => { q = qi.value; const pos = qi.selectionStart; render(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); };
    $$('[data-pick]').forEach((b) => (b.onclick = () => onPick(b.dataset.pick)));
  }

  function render() {
    const s = state;
    if (s.seasonOver) { main.innerHTML = `<div class="card"><h2>${esc(s.name)}</h2><p>The season is over. See <a href="standings.html">Standings</a>.</p></div>`; return; }
    const headerHtml = `<div class="card hero"><div class="row"><h1 style="margin:0">${esc(s.name)}</h1><div class="spacer"></div>
        <button class="sm ghost" id="logout">Sign out</button></div>
      <div class="meta" style="margin-top:6px"><span>Half ${s.half}</span><span>Next: ${esc(s.nextEvent.name)} · locks ${when(s.nextEvent.start)}</span>
        ${s.halfLocked ? `<span><b>${s.tradesLeft}</b> of ${boot.league.tradesPerHalf} trades left</span>` : ''}</div></div>`;

    if (draft) {
      // ----- roster builder -----
      const total = draft.reduce((a, id) => a + salaryOf(id), 0);
      const remaining = boot.league.cap - total;
      main.innerHTML = headerHtml + `
        <div class="notice ${s.roster.length ? 'ok' : ''}">${s.halfLocked
          ? `You don't have a Half ${s.half} roster yet. Your team counts starting with the next tournament.`
          : `Half ${s.half} rosters are open until <b>${when(s.halfFirstEvent.start)}</b> (${esc(s.halfFirstEvent.name)}). Change it as much as you like until then — after that, you get ${boot.league.tradesPerHalf} trades.`}</div>
        <div class="grid2">
          <div class="card"><h2>Golfers</h2>${playerList((p) => !draft.includes(p.id) && draft.length < boot.league.rosterSize && p.salary <= remaining, 'Add')}</div>
          <div class="card"><h2>Your roster <span class="muted small">(${draft.length}/${boot.league.rosterSize})</span></h2>${capBar(total)}
            <div style="margin-top:10px">${Array.from({ length: boot.league.rosterSize }, (_, i) => {
              const id = draft[i];
              return id ? `<div class="slot"><span class="nm">${esc(nameOf(id))}</span><span class="sal">${shortMoney(salaryOf(id))}</span><button class="sm danger" data-rm="${id}">✕</button></div>`
                : '<div class="slot empty"><span class="nm">Open slot</span></div>';
            }).join('')}</div>
            <div class="row" style="margin-top:14px"><button id="save" ${draft.length === boot.league.rosterSize && total <= boot.league.cap ? '' : 'disabled'}>Save roster</button>
              ${s.roster.length ? '<span class="small muted">Saved roster on file ✓</span>' : '<span class="small muted">Not saved yet</span>'}</div></div>
        </div>`;
      wireList((id) => { draft.push(id); render(); });
      $$('[data-rm]').forEach((b) => (b.onclick = () => { draft = draft.filter((x) => x !== b.dataset.rm); render(); }));
      $('#save').onclick = async () => {
        try {
          const names = Object.fromEntries(draft.map((id) => [id, nameOf(id)]));
          state = await api('roster', { ...creds, players: draft, names });
          draft = state.canSetRoster ? state.roster.map((p) => p.id) : null;
          toast('Roster saved'); render();
        } catch (e) { toast(e.message); }
      };
    } else {
      // ----- locked roster + trades -----
      const total = s.rosterSalary;
      const outSal = tradeOut ? salaryOf(tradeOut) : 0;
      const room = boot.league.cap - total + outSal;
      const ids = s.roster.map((p) => p.id);
      main.innerHTML = headerHtml + `
        <div class="grid2">
          <div class="card"><h2>Your roster</h2>${capBar(total)}
            <div style="margin-top:10px">${s.roster.map((p) => `<div class="slot"><span class="nm">${esc(p.name)}</span><span class="sal">${shortMoney(p.salary)}</span>
              <button class="sm ${tradeOut === p.id ? '' : 'ghost'}" data-out="${p.id}" ${s.tradesLeft > 0 ? '' : 'disabled'}>${tradeOut === p.id ? 'Trading…' : 'Trade'}</button></div>`).join('')}</div>
            <p class="small muted">Trades take effect at the next tournament (${esc(s.nextEvent.name)}). You can undo your most recent trade until then.</p>
            <h3 style="margin-top:16px">Trades this half</h3>
            ${s.trades.length ? s.trades.map((t, i) => `<div class="slot"><span class="nm">${esc(t.outName)} → ${esc(t.inName)}</span>
              <span class="small muted">${dateShort(new Date(t.at).toISOString())}</span>${t.pending ? '<span class="badge pending">Pending</span>' : ''}
              ${t.pending && i === s.trades.length - 1 ? '<button class="sm danger" id="undo">Undo</button>' : ''}</div>`).join('') : '<p class="muted small">None yet.</p>'}
          </div>
          <div class="card">${tradeOut
            ? `<h2>Replace ${esc(nameOf(tradeOut))}</h2><p class="small muted">You can spend up to <b>${money(room)}</b> on the replacement.</p>
               ${playerList((p) => !ids.includes(p.id) && p.salary <= room, 'Trade in')}`
            : `<h2>Make a trade</h2><p class="muted">${s.tradesLeft > 0 ? 'Tap <b>Trade</b> next to a golfer to swap him out.' : 'You have used all your trades this half.'}</p>`}
          </div>
        </div>`;
      $$('[data-out]').forEach((b) => (b.onclick = () => { tradeOut = tradeOut === b.dataset.out ? null : b.dataset.out; render(); }));
      if (tradeOut) wireList(async (inId) => {
        if (!confirm(`Trade ${nameOf(tradeOut)} for ${nameOf(inId)}? This uses 1 of your ${s.tradesLeft} remaining trades.`)) return;
        try { state = await api('trade', { ...creds, out: tradeOut, in: inId, inName: nameOf(inId) }); tradeOut = null; toast('Trade made'); render(); }
        catch (e) { toast(e.message); }
      });
      const u = $('#undo');
      if (u) u.onclick = async () => { try { state = await api('undo-trade', creds); toast('Trade undone'); render(); } catch (e) { toast(e.message); } };
    }
    main.insertAdjacentHTML('beforeend', `<div class="card"><h3>Change PIN</h3><div class="row"><input id="np" type="password" inputmode="numeric" placeholder="New 4–8 digit PIN"><button class="ghost" id="cp">Update PIN</button></div></div>`);
    $('#cp').onclick = async () => {
      try { await api('pin', { ...creds, newPin: $('#np').value }); creds.pin = $('#np').value; localStorage.setItem('golfMe', JSON.stringify(creds)); toast('PIN updated'); }
      catch (e) { toast(e.message); }
    };
    $('#logout').onclick = () => { localStorage.removeItem('golfMe'); location.reload(); };
  }
  start();
}

// ---------- RULES ----------
async function pageRules() {
  header('rules.html');
  const boot = await api('bootstrap').catch(() => null);
  const L = boot?.league || { cap: 5e6, rosterSize: 10, tradesPerHalf: 4 };
  const pays = boot?.payouts || [6, 5, 4, 3, 2, 1, -1, -2, -3, -4, -5, -6];
  const h2 = boot?.events?.find((e) => e.id === boot.half2StartEventId);
  const first = boot?.events?.[0], last = boot?.events?.[boot.events.length - 1];
  $('main').innerHTML = `<div class="card"><h1>How it works</h1>
    <h3>Season</h3><p>Every official PGA Tour event from ${first ? `<b>${esc(first.name)}</b>` : 'The American Express'} through ${last ? `<b>${esc(last.name)}</b>` : 'the TOUR Championship'} counts — ${boot?.events?.length || ''} tournaments. In weeks with two events, only the main event counts (for example, The Open instead of the opposite-field event that week).
    The season is split into two halves${h2 ? `; Half 2 starts with <b>${esc(h2.name)}</b>` : ''}.</p>
    <h3>Your team</h3><p>Pick <b>${L.rosterSize} golfers</b> at the start of each half with a total salary of <b>${money(L.cap)}</b> or less. Salaries come from the prior year's PGA Tour money list: #1 is $1,500,000, dropping in equal steps to $100,000 at #150 (rounded to the nearest $1,000). Anyone outside the top 150 costs $100,000.</p>
    <p>You can change your roster as often as you like until the first tournament of the half begins. After that you get <b>${L.tradesPerHalf} trades per half</b> (one golfer out, one in, still under the cap). A trade takes effect at the next tournament. Unused trades don't carry over.</p>
    <h3>Scoring</h3><p>Each week your team's score is the total official prize money your ${L.rosterSize} golfers won. Golfers who miss the cut, withdraw, or don't play earn $0.
    During a tournament the site shows <i>projected</i> money from each golfer's current position, using the standard PGA Tour payout percentages and splitting ties evenly. Once ESPN posts official earnings, those replace the projections.</p>
    <h3>Weekly payouts</h3><table style="max-width:360px"><thead><tr><th>Place</th><th class="num">Payout</th></tr></thead><tbody>
      ${pays.map((p, i) => `<tr><td>${i + 1}</td><td class="num">${pay(p)}</td></tr>`).join('')}</tbody></table>
    <p class="small muted">If teams tie, they split the payouts for the places they cover (two teams tied for 1st each get $5.50).</p></div>`;
}

// ---------- ADMIN ----------
async function pageAdmin() {
  header('');
  const main = $('main');
  let pw = sessionStorage.getItem('golfAdmin') || '';
  let st, tab = 'teams', q = '';
  const call = (action, extra = {}) => api('admin', { password: pw, action, ...extra });

  async function refresh() {
    try { st = await call('status'); sessionStorage.setItem('golfAdmin', pw); render(); }
    catch (e) { sessionStorage.removeItem('golfAdmin'); loginForm(e.message); }
  }
  function loginForm(msg) {
    main.innerHTML = `<div class="card" style="max-width:420px;margin:30px auto"><h2>Commissioner</h2>${msg ? `<div class="notice bad">${esc(msg)}</div>` : ''}
      <div class="row"><input id="pw" type="password" placeholder="Commissioner password" style="flex:1"><button id="go">Enter</button></div></div>`;
    const go = () => { pw = $('#pw').value; refresh(); };
    $('#go').onclick = go; $('#pw').onkeydown = (e) => { if (e.key === 'Enter') go(); };
  }
  const act = async (action, extra, msg) => { try { await call(action, extra); toast(msg || 'Saved'); await refresh(); } catch (e) { toast(e.message); } };

  function render() {
    const cfg = st.config, sal = st.salaries;
    const salMap = Object.fromEntries([...sal.players, ...(sal.extras || []).map((p) => ({ ...p, salary: 100000 }))].map((p) => [p.id, p]));
    const nm = (id) => salMap[id]?.name || id;
    const tabs = [['teams', 'Teams'], ['salaries', 'Salaries'], ['schedule', 'Schedule & halves'], ['rosters', 'Rosters'], ['tools', 'Tools']];
    let body = '';
    if (tab === 'teams') {
      body = `<div class="card"><h2>Teams (${st.managers.length})</h2>
        <div class="row" style="margin-bottom:12px"><input id="nm" placeholder="Name"><input id="np" placeholder="PIN (4–8 digits)" inputmode="numeric"><button id="add">Add team</button></div>
        <table><tbody>${st.managers.map((m) => `<tr><td><b>${esc(m.name)}</b></td>
          <td class="num"><button class="sm ghost" data-reset="${m.id}">Reset PIN</button> <button class="sm ghost" data-rename="${m.id}">Rename</button> <button class="sm danger" data-del="${m.id}">Remove</button></td></tr>`).join('')}</tbody></table>
        <p class="small muted">Give each guy his PIN. They sign in on <b>My Team</b> and can change it.</p></div>`;
    } else if (tab === 'salaries') {
      const ql = q.toLowerCase();
      const list = sal.players.filter((p) => !ql || p.name.toLowerCase().includes(ql));
      body = `<div class="card"><h2>Salaries</h2>
        ${sal.players.length ? `<p>${sal.players.length} golfers from the <b>${sal.fromSeason}</b> money list · ${sal.locked ? '<span class="badge final">Locked</span>' : '<span class="badge pending">Unlocked</span>'}</p>` : '<div class="notice">No salaries yet. Generate them from last season\'s money list.</div>'}
        <div class="row" style="margin-bottom:12px">
          <input id="season" value="${cfg.season - 1}" style="width:90px"><button id="gen" ${sal.locked ? 'disabled' : ''}>Generate from money list</button>
          ${sal.players.length ? `<button class="ghost" id="lock">${sal.locked ? 'Unlock' : 'Lock salaries'}</button>` : ''}
        </div>
        ${sal.players.length ? `<input id="q" placeholder="Search…" value="${esc(q)}" style="width:100%;margin-bottom:10px">
        <div class="scroll" style="max-height:520px"><table><thead><tr><th>#</th><th>Golfer</th><th class="num">${sal.fromSeason} money</th><th class="num">Salary</th><th></th></tr></thead><tbody>
          ${list.map((p) => `<tr><td>${p.rank}</td><td>${esc(p.name)}</td><td class="num">${money(p.money)}</td><td class="num">${money(p.salary)}</td>
            <td><button class="sm ghost" data-sal="${p.id}">Edit</button></td></tr>`).join('')}</tbody></table></div>` : ''}
        <p class="small muted">Lock salaries once the league agrees on them so a later ESPN update can't change anything. Golfers not on this list cost $100,000.</p></div>`;
    } else if (tab === 'schedule') {
      body = `<div class="card"><h2>${cfg.season} schedule</h2>
        <div class="row" style="margin-bottom:12px"><label><b>Half 2 starts with:</b></label>
          <select id="h2"><option value="">— not set —</option>${cfg.events.filter((e) => e.include).map((e) => `<option value="${e.id}" ${e.id === cfg.half2StartEventId ? 'selected' : ''}>${dateShort(e.start)} · ${esc(e.name)}</option>`).join('')}</select>
          <button id="saveh2">Save</button><div class="spacer"></div><button class="ghost" id="reload">Refresh from ESPN</button></div>
        ${cfg.half2StartEventId ? '' : '<div class="notice">Set the first tournament of Half 2 before the season starts.</div>'}
        <table><thead><tr><th>Counts</th><th>Dates</th><th>Tournament</th></tr></thead><tbody>
        ${cfg.events.map((e) => `<tr class="${e.include ? '' : 'cut'}"><td><input type="checkbox" data-inc="${e.id}" ${e.include ? 'checked' : ''}></td><td>${dateShort(e.start)}</td><td>${esc(e.name)}${e.id === cfg.half2StartEventId ? ' <span class="badge final">Half 2 starts</span>' : ''}</td></tr>`).join('')}
        </tbody></table><p class="small muted">One event per week: checking an event un-checks the other event that week. Rosters and trades lock at each tournament's ESPN start time.</p></div>`;
    } else if (tab === 'rosters') {
      body = st.managers.map((m) => {
        const rec = st.rosters[m.id] || { halves: {} };
        return `<div class="card"><h3>${esc(m.name)}</h3>${[1, 2].map((h) => {
          const r = rec.halves?.[h];
          return `<div style="margin-bottom:10px"><b>Half ${h}:</b> ${r?.initial?.length ? r.initial.map((id) => esc(nm(id))).join(', ') : '<span class="muted">no roster</span>'}
            ${(r?.trades || []).map((t, i) => `<div class="small">Trade ${i + 1}: ${esc(nm(t.out))} → ${esc(nm(t.in))} <span class="muted">${new Date(t.at).toLocaleString()}</span>
              <button class="sm danger" data-dt="${m.id}|${h}|${i}">delete</button></div>`).join('')}
            <div><button class="sm ghost" data-ov="${m.id}|${h}">Override Half ${h} roster</button></div></div>`;
        }).join('')}</div>`;
      }).join('') || '<div class="card muted">No teams yet.</div>';
    } else {
      body = `<div class="card"><h2>Rescore a tournament</h2><p class="small muted">Final results are saved once ESPN posts official money. If ESPN corrects them later, clear the saved copy to re-pull.</p>
        <div class="row"><select id="ce">${cfg.events.filter((e) => e.include).map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select><button class="ghost" id="clear">Clear saved result</button></div></div>
        <div class="card"><h2>Add a golfer manually</h2><p class="small muted">Only needed if someone wants a golfer who isn't on the money list and isn't in the next tournament's field yet. Get the ID from his ESPN profile URL.</p>
        <div class="row"><input id="gid" placeholder="ESPN id"><input id="gname" placeholder="Name"><button class="ghost" id="addg">Add ($100K)</button></div></div>`;
    }
    main.innerHTML = `<div class="row" style="margin-bottom:14px"><h1 style="margin:0">Commissioner</h1><div class="spacer"></div>
      <div class="seg">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>${body}`;
    $$('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; render(); }));

    // wire
    const on = (sel, fn) => { const el = $(sel); if (el) el.onclick = fn; };
    on('#add', () => act('addManager', { name: $('#nm').value, pin: $('#np').value }, 'Team added'));
    $$('[data-reset]').forEach((b) => (b.onclick = () => { const pin = prompt('New PIN (4–8 digits)'); if (pin) act('resetPin', { managerId: b.dataset.reset, pin }, 'PIN reset'); }));
    $$('[data-rename]').forEach((b) => (b.onclick = () => { const name = prompt('New name'); if (name) act('renameManager', { managerId: b.dataset.rename, name }); }));
    $$('[data-del]').forEach((b) => (b.onclick = () => confirm('Remove this team and its rosters?') && act('removeManager', { managerId: b.dataset.del }, 'Removed')));
    on('#gen', () => { toast('Pulling money list…'); act('generateSalaries', { season: $('#season').value }, 'Salaries generated'); });
    on('#lock', () => act('lockSalaries', { locked: !sal.locked }));
    const qi = $('#q');
    if (qi) qi.oninput = () => { q = qi.value; const p = qi.selectionStart; render(); const n = $('#q'); n.focus(); n.setSelectionRange(p, p); };
    $$('[data-sal]').forEach((b) => (b.onclick = () => { const v = prompt('Salary in dollars', salMap[b.dataset.sal].salary); if (v) act('setSalary', { id: b.dataset.sal, salary: Number(String(v).replace(/[^\d]/g, '')) }); }));
    on('#saveh2', () => act('setConfig', { half2StartEventId: $('#h2').value }));
    on('#reload', () => act('loadSchedule', {}, 'Schedule refreshed'));
    $$('[data-inc]').forEach((c) => (c.onchange = () => act('setConfig', { include: { [c.dataset.inc]: c.checked } })));
    $$('[data-dt]').forEach((b) => (b.onclick = () => { const [managerId, half, index] = b.dataset.dt.split('|'); confirm('Delete this trade?') && act('deleteTrade', { managerId, half: Number(half), index: Number(index) }); }));
    $$('[data-ov]').forEach((b) => (b.onclick = () => {
      const [managerId, half] = b.dataset.ov.split('|');
      const txt = prompt('Enter 10 golfer names separated by commas (must match the salary list):');
      if (!txt) return;
      const all = Object.values(salMap);
      const ids = [], missing = [];
      for (const n of txt.split(',').map((s) => s.trim()).filter(Boolean)) {
        const hit = all.find((p) => p.name.toLowerCase() === n.toLowerCase()) || all.find((p) => p.name.toLowerCase().includes(n.toLowerCase()));
        hit ? ids.push(hit.id) : missing.push(n);
      }
      if (missing.length) return toast('Not found: ' + missing.join(', '));
      act('overrideRoster', { managerId, half: Number(half), players: ids, keepTrades: confirm('Keep this half\'s existing trades? (OK = keep, Cancel = clear them)') }, 'Roster overridden');
    }));
    on('#clear', () => act('clearResult', { eventId: $('#ce').value }, 'Cleared — it will re-pull on next view'));
    on('#addg', () => act('addGolfer', { id: $('#gid').value.trim(), name: $('#gname').value.trim() }, 'Golfer added'));
  }
  pw ? refresh() : loginForm();
}

const pages = { live: pageLive, standings: pageStandings, team: pageTeam, rules: pageRules, admin: pageAdmin };
pages[document.body.dataset.page]?.();
