// 🃏 Ultimate Team on the server: team names, daily points, packs, lineups, the challenge queue and games, in two modes:
//   permanent (the "ut" section of a profile)   and   🗓️ seasonal (the "sea" section, reset every two weeks)
// Each profile gets a "ut" section:
//   { team: { name, abbr }, cards: [card], lineup: { slot: card id }, comp: { slot: card id } (⚔ competitive lineup),
//     starter: true once the free pack is opened, daily: 'YYYY-MM-DD' last claimed, rec: { w, l },
//     unseen: [game ids someone played against your queued team], bot: { rec: { level: { w, l } }, day, pts },
//     seasonDay, seasons: [last 20 schedule runs], titles, staff, rookie, collected: { collection id: when turned in } }
// and, while a season is on, a "sea" section with the same kind of fields for that season (its own cards, lineup and
// record), plus n (which season), coins, xp, got (milestones reached) and xpDay. The team name is shared.
// New fields are added the first time an older profile is used, so nothing anyone has is ever reset.
// Shared state sits next to the profiles in "testnfl profiles\ultimate": queue.json (open games), games.json (a list
// of recent results), games\<id>.json (each game in full, so it replays exactly), pulls.json (every Legendary pull)
// and seasons.json (finished seasons' final standings).
// The server opens packs and plays the games, so nobody gets a better pack or result by refreshing.
const fs = require('fs');
const path = require('path');
const profiles = require('./profiles');
const UT = require('./app/ultimate.js');
const ACH = require('./app/achievements.js');

const UDIR = path.join(profiles.DIR, 'ultimate'), GDIR = path.join(UDIR, 'games');
fs.mkdirSync(GDIR, { recursive: true });
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v)); fs.renameSync(f + '.tmp', f); };
const QUEUE = path.join(UDIR, 'queue.json'), GAMES = path.join(UDIR, 'games.json'), PULLS = path.join(UDIR, 'pulls.json'), SEASONS = path.join(UDIR, 'seasons.json');
const KEEP_GAMES = 500; // results listed (every game file is kept)
// 🏪 the marketplace (market.json: listings, each holding its card until it's bought or taken back) and 🤝 trade offers
// (trades.json). Both are for the permanent collection only.
const PVP = path.join(UDIR, 'livegames.json'), MARKET = path.join(UDIR, 'market.json'), TRADES = path.join(UDIR, 'trades.json');
const MARKET_RARITIES = ['legendary', 'mythic'], SEA_MARKET_RARITIES = ['epic', 'legendary', 'mythic'], MAX_LISTINGS = 10, MAX_PRICE = 1e6, MAX_OPEN = 20;
// VM_SEASON_EPOCH (milliseconds) moves the season calendar, for testing; normally Season 1 starts on UT.SEASON.epoch
const EPOCH = +process.env.VM_SEASON_EPOCH || UT.SEASON.epoch;
const seasonNow = () => UT.seasonNow(Date.now(), EPOCH), span = n => UT.seasonSpan(n, EPOCH);

// the card pool comes from the 17-0 data, re-read after a refresh rebuilds it
let POOLS = null, COLLECTIONS = [], HEADS = {}, LOGOS = {}, COLORS = {}, poolStamp = 0;
function pools() {
  const f = path.join(__dirname, 'app', 'perfect.js'), m = fs.statSync(f).mtimeMs;
  if (m !== poolStamp) {
    const s = fs.readFileSync(f, 'utf8'), P = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
    POOLS = UT.makePools(P); COLLECTIONS = UT.makeCollections(P, POOLS); HEADS = P.heads || {}; LOGOS = P.logos || {}; COLORS = P.colors || {}; poolStamp = m;
  }
  return POOLS;
}
const collections = () => (pools(), COLLECTIONS);
// 🏆 this NFL season's Super Bowl, once it's in the schedule: { teams: [away, home], qbs: [their QBs as 99 Mythic cards] }.
// A QB is the one who started the game, or until it's played, the last one to start for that team this season.
const { currentSeason } = require('./fetch');
const roman = n => [[50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']].reduce((s, [v, r]) => { while (n >= v) { s += r; n -= v; } return s; }, '');
let SB = null, sbStamp = -1;
function superBowl() {
  const f = path.join(__dirname, 'data', 'raw', 'games.csv'); let m = 0; try { m = fs.statSync(f).mtimeMs; } catch { return null; }
  if (m === sbStamp) return SB;
  sbStamp = m; SB = null; pools();
  const lines = fs.readFileSync(f, 'utf8').trim().split('\n'), h = lines[0].split(','), ix = k => h.indexOf(k), cy = String(currentSeason());
  const rows = lines.slice(1).map(l => l.split(',')).filter(r => r[ix('season')] === cy), sb = rows.find(r => r[ix('game_type')] === 'SB');
  if (!sb) return null;
  const teams = [sb[ix('away_team')], sb[ix('home_team')]];
  const qb = (t, side) => {
    let id = sb[ix(side + '_qb_id')], name = sb[ix(side + '_qb_name')];
    if (!id) { const last = rows.filter(r => (r[ix('away_team')] === t && r[ix('away_qb_id')]) || (r[ix('home_team')] === t && r[ix('home_qb_id')])).pop(); if (last) { const sd = last[ix('away_team')] === t ? 'away' : 'home'; id = last[ix(sd + '_qb_id')]; name = last[ix(sd + '_qb_name')]; } }
    return id ? { k: `${id}|${cy}`, g: 'QB', n: name, s: +cy, t, gr: 99, l: `Super Bowl ${roman(+cy - 1965)} starter`, ...(HEADS[id] ? { h: HEADS[id] } : {}) } : null;
  };
  const qbs = [qb(teams[0], 'away'), qb(teams[1], 'home')];
  SB = { teams, qbs: qbs.every(Boolean) ? qbs : null };
  return SB;
}
// a season's two Mythics (UT.seasonCards: Legends from Season 2, the Super Bowl QBs in the Super Bowl season)
const sCards = n => UT.seasonCards(pools(), n, UT.seasonPlan(n).mods.superBowl ? superBowl()?.qbs || null : null);
// the cards a season's packs and game rewards come from (its special rules: all Mythics, an era, the Super Bowl teams…)
let SPOOL = { key: '' };
function seaPools(n) {
  const sb = UT.seasonPlan(n).mods.superBowl ? superBowl()?.teams || [] : [];
  pools(); const key = `${n}|${poolStamp}|${sb}`;
  if (SPOOL.key !== key) SPOOL = { key, pools: UT.seasonPools(pools(), n, sb) };
  return SPOOL.pools;
}
const isChase = c => c.gr >= 90; // Legendary and Mythic pulls go in the log
const today = () => new Date().toLocaleDateString('en-CA'); // the server's own date, YYYY-MM-DD
const uid = () => Math.random().toString(36).slice(2, 10);
const defaultTeam = p => ({ name: `${p.name}'s Squad`.slice(0, 24), abbr: (p.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3) || 'UT').toUpperCase() });
// points for and against, from every saved permanent game (once; after that each game adds its own)
let PFPA = null;
function pfpaOf(pid) {
  if (!PFPA) {
    PFPA = {};
    for (const f of fs.readdirSync(GDIR)) {
      const g = readJson(path.join(GDIR, f), null); if (!g || g.seasonal) continue;
      for (const [side, us, them] of [['home', g.hs, g.as], ['away', g.as, g.hs]]) { const pid = g[side]?.pid; if (pid) { const x = (PFPA[pid] ||= { pf: 0, pa: 0 }); x.pf += us; x.pa += them; } }
    }
  }
  return { ...(PFPA[pid] || { pf: 0, pa: 0 }) };
}
// (profiles.load and the sidebar list run every profile through this)
profiles.setTouch(p => { if (p.ut?.rec && p.ut.rec.pf == null) Object.assign(p.ut.rec, pfpaOf(p.id)); return p; });
function utOf(p) {
  const ut = (p.ut ||= { team: defaultTeam(p), cards: [], lineup: {}, starter: false, daily: '', rec: { w: 0, l: 0 }, unseen: [] });
  // added later: filled in (never reset) for profiles made before them
  if (ut.live && ut.live.v !== 2) delete ut.live;
  ut.bot ||= { rec: {}, day: '', pts: 0 }; ut.seasons ||= []; ut.seasonDay ||= ''; ut.titles ||= 0; ut.collected ||= {}; ut.comp ||= {};
  if (ut.staff === undefined) ut.staff = false; // the Staff pack is for everyone, including teams made before coaches and stadiums
  // 📸 cards opened before cards had photos get their player's headshot
  pools(); for (const c of ut.cards) { const h = HEADS[c.k.split('|')[0]]; if (h && c.h !== h) c.h = h; }
  return ut;
}
// 🗓️ this season's section of a profile (a fresh one if it's from an older season, which finalizeSeasons has wrapped up)
function seaOf(p) {
  const n = seasonNow(); if (!n) return null;
  if (!p.sea || p.sea.n !== n) p.sea = { n, cards: [], lineup: {}, comp: {}, starter: false, daily: '', coins: UT.SEASON.coins, rec: { w: 0, l: 0, pf: 0, pa: 0 }, unseen: [], bot: { rec: {}, day: '', pts: 0 }, xp: 0, got: [], xpDay: { day: '', games: 0 }, seasonDay: '', seasons: [] };
  p.sea.seasons ||= []; p.sea.seasonDay ||= '';
  if (p.sea.live && p.sea.live.v !== 2) delete p.sea.live;
  p.sea.team = utOf(p).team; // the team name is shared between the modes
  return p.sea;
}
// which: 'main' (the lineup) or 'comp' (the ⚔ competitive lineup)
const cardsOf = (ut, which = 'main') => Object.fromEntries(Object.entries(which === 'comp' ? ut.comp || {} : ut.lineup).map(([s, u]) => [s, ut.cards.find(c => c.u === u)]).filter(([, c]) => c));
const held = ut => new Set([...Object.values(ut.lineup), ...Object.values(ut.comp || {})]); // cards in either lineup can't be sold, traded or turned in
const full = ut => UT.REQUIRED.every(([s]) => cardsOf(ut)[s]); // the 11 players (coach and stadium are optional)
// ⚔ The Gauntlet (a compOnly season): the season's one lineup is a competitive one, and every game needs it to fit
const isComp = ut => !!(ut?.n && UT.seasonPlan(ut.n).mods.compOnly);
const ready = ut => (isComp(ut) ? !UT.compCheck(cardsOf(ut)) : full(ut));
const notReady = ut => (isComp(ut) ? UT.compCheck(cardsOf(ut)) : 'Fill every spot in your lineup first.');

// ---------- the two modes behind one set of actions: whose cards, and what money ----------
// ctx = { mode, ut (the cards, lineup and record being played with), unit, balance(), spend(n, why), earn(n, why, extra), add(cards, how, unlocked) }
function ctxOf(p, mode) {
  if (mode === 'season') {
    const sea = seaOf(p); if (!sea) throw new Error(`Seasonal mode starts ${new Date(EPOCH).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}.`);
    return { mode, ut: sea, unit: 'coins', balance: () => sea.coins,
      spend: n => { if (n > sea.coins) throw new Error(`Not enough coins: you have ${sea.coins}.`); sea.coins -= n; },
      earn: n => { sea.coins += n; return n; }, add: cards => { sea.cards.push(...cards); } };
  }
  const ut = utOf(p);
  return { mode: 'main', ut, unit: 'points', balance: () => p.balance,
    spend: (n, why) => { if (n > p.balance) throw new Error(`Not enough points: you have ${p.balance}.`); p.ledger.push({ at: new Date().toISOString(), pts: -n, reason: why }); p.balance -= n; },
    earn: (n, why, extra) => profiles.credit(p, n, why, extra), add: (cards, how, unlocked) => addCards(p, cards, how, unlocked) };
}

function state(p, mode = 'main') {
  if (mode === 'season') {
    const sea = seaOf(p);
    if (!sea) return { mode, unit: 'coins', season: { n: 0, starts: EPOCH } };
    const n = sea.n, sp = span(n), last = readJson(SEASONS, { results: {} }).results[n - 1];
    const plan = UT.seasonPlan(n);
    return { mode, unit: 'coins', team: sea.team, cards: sea.cards, lineup: sea.lineup, comp: isComp(sea) ? sea.lineup : {}, compErr: isComp(sea) ? UT.compCheck(cardsOf(sea)) : null, compOnly: isComp(sea), starter: sea.starter, staff: true, collected: {},
      seasonReady: sea.seasonDay !== today(), seasons: sea.seasons.slice(0, 10), schedule: plan.schedule,
      dailyReady: sea.daily !== today(), daily: UT.SEASON.daily, rec: sea.rec, unseen: sea.unseen, balance: sea.coins, points: p.balance, packs: ['season'],
      bot: { rec: sea.bot.rec, ptsToday: sea.bot.day === today() ? sea.bot.pts : 0, winsToday: sea.bot.day === today() ? sea.bot.wins || 0 : 0, lossesToday: sea.bot.day === today() ? sea.bot.losses || 0 : 0, cap: plan.botCap, levels: plan.mods.bots || null }, live: sea.live ? livePublic(sea.live) : null, pvp: pvpOf(p.id), pvpGames: pvpGames(p.id), livePvp: plan.livePvp, xpRules: plan.xp, tactics: UT.planOf(p.prefs?.tactics), balanced: !!p.prefs?.balanced,
      season: { n, plan, starts: sp.starts, ends: sp.ends, xp: sea.xp, got: sea.got, doubleLeft: Math.max(0, UT.SEASON.doubleXp - (sea.xpDay.day === today() ? sea.xpDay.games : 0)),
        cards: sCards(n), board: seasonBoard(n), last: last ? { n: last.n, name: UT.seasonName(last.n), champion: last.standings.find(r => r.pid === last.champion) || null, top: last.standings.slice(0, 5) } : null } };
  }
  const ut = utOf(p);
  return { mode, unit: 'points', team: ut.team, cards: ut.cards, lineup: ut.lineup, starter: ut.starter, dailyReady: ut.daily !== today(), daily: UT.DAILY, rec: ut.rec, unseen: ut.unseen, balance: p.balance,
    packs: ['standard', 'premium', 'legend'], bot: { rec: ut.bot.rec, ptsToday: ut.bot.day === today() ? ut.bot.pts : 0 }, live: ut.live ? livePublic(ut.live) : null, pvp: pvpOf(p.id), pvpGames: pvpGames(p.id), livePvp: true, seasonReady: ut.seasonDay !== today(), seasons: ut.seasons.slice(0, 10), titles: ut.titles,
    staff: ut.staff, collected: ut.collected, tactics: UT.planOf(p.prefs?.tactics), balanced: !!p.prefs?.balanced, competitive: !!p.prefs?.competitive,
    comp: ut.comp, compErr: UT.compCheck(cardsOf(ut, 'comp')),
    rookie: { earned: profiles.earnedOf(p), until: profiles.ROOKIE_UNTIL, bundle: !ut.rookie && profiles.earnedOf(p) < profiles.ROOKIE_UNTIL } };
}

// ---------- 🗓️ seasons: standings, XP and milestones, and wrapping a season up ----------
// the season's standings: the best record against players (wins minus losses, then wins, then point differential)
const standing = (a, b) => (b.w - b.l) - (a.w - a.l) || b.w - a.w || b.diff - a.diff || b.xp - a.xp;
function seasonBoard(n) {
  return profiles.all().filter(p => p.sea?.n === n && (p.sea.xp > 0 || p.sea.rec.w + p.sea.rec.l > 0)).map(p => ({ pid: p.id, name: p.name, team: p.sea.team?.name || p.ut?.team?.name || '', abbr: p.sea.team?.abbr || '',
    w: p.sea.rec.w, l: p.sea.rec.l, diff: (p.sea.rec.pf || 0) - (p.sea.rec.pa || 0), xp: p.sea.xp, ovr: UT.ratings(cardsOf(p.sea)).ovr })).sort(standing);
}
// XP for a seasonal game (the first SEASON.doubleXp games of a day count double), and any milestones it reaches
function addXp(p, sea, base, unlocked, reached = []) {
  const d = today(); if (sea.xpDay.day !== d) sea.xpDay = { day: d, games: 0 };
  const xp = base * (sea.xpDay.games < UT.SEASON.doubleXp ? 2 : 1);
  sea.xpDay.games++; sea.xp += xp;
  UT.SEASON.milestones.forEach((m, i) => {
    if (sea.got.includes(i) || sea.xp < m.xp) return;
    sea.got.push(i);
    const nm = UT.seasonPlan(sea.n).name, why = `${nm} milestone: ${UT.milestoneText(m, sea.n)}`;
    if (m.pts) profiles.credit(p, m.pts, why);
    if (m.pack) for (let k = 0; k < (m.n || 1); k++) addCards(p, UT.openPack(m.pack, pools()).map(c => ({ u: uid(), ...c })), `${nm} milestone`, unlocked);
    if (m.title) addTitle(p, `s${sea.n}-vet`, `${nm} Veteran`, UT.seasonPlan(sea.n).icon);
    if (m.mythic) { addCards(p, [{ u: uid(), ...sCards(sea.n).track }], `${nm} milestones`, unlocked); profiles.award(p, 'sea_track', unlocked); }
    reached.push(UT.milestoneText(m, sea.n));
  });
  return { xp, reached };
}
const addTitle = (p, key, name, icon) => { p.titles ||= []; if (!p.titles.some(t => t.key === key)) p.titles.push({ key, name, icon }); };
// a finished season: final standings, the champion's Mythic and title, everyone's rank in their history, and a fresh start
function finalize(n) {
  const rows = seasonBoard(n), champ = rows[0] && rows[0].w + rows[0].l > 0 ? rows[0] : null;
  rows.forEach((r, i) => {
    const p = profiles.load(r.pid); utOf(p);
    (p.seasonHistory ||= []).unshift({ n, name: UT.seasonName(n), rank: i + 1, of: rows.length, w: r.w, l: r.l, pf: p.sea?.rec?.pf || 0, pa: p.sea?.rec?.pa || 0, xp: r.xp, champ: r === champ });
    if (r === champ) {
      addCards(p, [{ u: uid(), ...sCards(n).champ }], `${UT.seasonPlan(n).name} champion`, []);
      addTitle(p, `s${n}-champ`, `${UT.seasonPlan(n).name} Champion`, '🏆');
      profiles.award(p, 'sea_champ', []);
    }
    delete p.sea;
    profiles.save(p);
  });
  return { n, at: new Date().toISOString(), champion: champ?.pid || null, standings: rows };
}
// wrap up any season that has ended (run before every Ultimate Team request, so it happens the first time anyone shows up)
function finalizeSeasons() {
  const cur = seasonNow(), st = readJson(SEASONS, { done: 0, results: {} });
  if (st.done >= cur - 1) return;
  for (let n = st.done + 1; n < cur; n++) { st.results[n] = finalize(n); st.done = n; }
  writeJson(SEASONS, st);
  writeJson(QUEUE, readJson(QUEUE, []).filter(e => !e.seasonal || e.seasonal >= cur)); // last season's queued teams are gone
  writeJson(MARKET, readJson(MARKET, []).filter(x => !x.seasonal || x.seasonal >= cur)); // and its market (the cards are gone with the season)
  const T = readJson(TRADES, []); for (const t of T) if (t.seasonal && t.seasonal < cur && liveTrade(t)) Object.assign(t, { status: 'expired', upd: new Date().toISOString() }); writeJson(TRADES, T);
}

// ---------- this season's league for 📅 schedule runs, from the Matchups data (app/data.js), like the 17-0 page ----------
let LEAGUE = null, leagueStamp = 0;
function league() {
  const f = path.join(__dirname, 'app', 'data.js'), m = fs.statSync(f).mtimeMs;
  if (m === leagueStamp) return LEAGUE;
  const s = fs.readFileSync(f, 'utf8'), D = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
  const base = Object.fromEntries(D.teams.map(t => [t, { pf: 0, pa: 0, gp: 0 }])), sched = Object.fromEntries(D.teams.map(t => [t, []]));
  for (const [season, week, , home, away, hs, as] of D.results) {
    if (season !== D.currentSeason || typeof week !== 'number') continue;
    for (const [t, pf, pa] of [[home, hs, as], [away, as, hs]]) if (base[t]) { base[t].gp++; base[t].pf += pf; base[t].pa += pa; }
    sched[home]?.push({ week, opp: away, home: true }); sched[away]?.push({ week, opp: home, home: false });
  }
  for (const [week, home, away] of D.remaining || []) { sched[home]?.push({ week, opp: away, home: true }); sched[away]?.push({ week, opp: home, home: false }); }
  D.teams.forEach(t => sched[t].sort((a, b) => a.week - b.week));
  // offense and defense from points scored / allowed, pulled 30% toward the league average
  const lg = D.teams.reduce((a, t) => a + base[t].pf, 0) / Math.max(1, D.teams.reduce((a, t) => a + base[t].gp, 0));
  const off = Object.fromEntries(D.teams.map(t => [t, base[t].gp ? lg + 0.7 * (base[t].pf / base[t].gp - lg) : lg]));
  const def = Object.fromEntries(D.teams.map(t => [t, base[t].gp ? lg + 0.7 * (base[t].pa / base[t].gp - lg) : lg]));
  const info = t => D.teamInfo?.[t] || {};
  LEAGUE = { season: D.currentSeason, lg, off, def, sched, teams: D.teams.map(t => ({ t, name: info(t).name || t, nick: info(t).nick || t, conf: info(t).conf })) };
  leagueStamp = m;
  return LEAGUE;
}

// ---------- 👑 Legendary pulls (the first time, the Legendaries people already have are added, undated) ----------
function pulls() {
  if (fs.existsSync(PULLS)) return readJson(PULLS, []);
  const list = [];
  for (const p of profiles.all()) for (const c of p.ut?.cards || []) if (isChase(c)) list.push({ at: null, pid: p.id, name: p.name, card: { n: c.n, s: c.s, t: c.t, g: c.g, gr: c.gr } });
  writeJson(PULLS, list);
  return list;
}
// ---------- 🏅 leaderboards ----------
function boards() {
  const rows = profiles.all().filter(p => p.ut?.cards?.length).map(p => {
    const ut = utOf(p), C = cardsOf(ut), R = UT.ratings(C);
    return { pid: p.id, name: p.name, team: ut.team.name, abbr: ut.team.abbr, w: ut.rec.w, l: ut.rec.l, titles: ut.titles, ovr: R.ovr, o: Math.round(R.o), d: Math.round(R.d), full: full(ut) };
  });
  const pct = r => (r.w + r.l ? r.w / (r.w + r.l) : 0);
  return {
    record: rows.filter(r => r.w + r.l > 0).sort((a, b) => b.w - a.w || pct(b) - pct(a) || a.l - b.l),
    overall: rows.filter(r => r.full).sort((a, b) => b.ovr - a.ovr || b.o - a.o),
  };
}
// what the hover popup on a player's name shows: title, records, points, last season and their showcase (pictures included)
function userCard(id) {
  const p = profiles.load(id); if (!p) throw new Error('No such profile.');
  const ut = utOf(p), byU = new Map(ut.cards.map(c => [c.u, c]));
  const chosen = (p.showcase?.cards || []).map(u => byU.get(u)).filter(Boolean), show = chosen.length ? chosen : ut.cards.slice().sort((a, b) => b.gr - a.gr).slice(0, 5);
  pools();
  const bot = Object.values(ut.bot.rec).reduce((s, x) => ({ w: s.w + x.w, l: s.l + x.l }), { w: 0, l: 0 });
  const picks = Object.values(p.pickem?.[Object.keys(p.pickem || {}).sort().pop()] || {}).filter(x => x.res);
  return { id: p.id, name: p.name, title: profiles.titleText(p), team: ut.team, earned: profiles.earnedOf(p), rec: ut.rec, bot, titles: ut.titles,
    pickem: { w: picks.filter(x => x.res === 'W').length, l: picks.filter(x => x.res === 'L').length }, achievements: Object.keys(p.achievements).length,
    lastSeason: p.seasonHistory?.[0] || null,
    showcase: show.map(c => ({ n: c.n, gr: c.gr, g: c.g, color: UT.rarityOf(c.gr).color, pic: UT.photos(c, LOGOS)[0] || '' })) };
}
function need(id) { const p = profiles.load(id); if (!p) throw new Error('No such profile.'); utOf(p); return p; }

// the best lineup from a collection: the highest grade at every spot, one card per player
function bestLineup(ut) {
  const used = new Set(), lineup = {};
  for (const [s, g] of UT.SLOTS) {
    const c = ut.cards.filter(x => x.g === g && !used.has(x.k.split('|')[0])).sort((a, b) => b.gr - a.gr)[0];
    if (c) { lineup[s] = c.u; used.add(c.k.split('|')[0]); }
  }
  return lineup;
}
const side = (p, ut, which = 'main') => ({ pid: p.id, name: p.name, team: ut.team.name, abbr: ut.team.abbr, cards: cardsOf(ut, which), ovr: UT.ratings(cardsOf(ut, which)).ovr });
// the game plan a request picked (and remember it as the profile's last one)
function planFrom(p, b) { const t = UT.planOf(b.tactics); (p.prefs ||= {}).tactics = t; return t; }
// new permanent cards go into the collection (and the 🏆 set, the pull log and the achievements; log: false for cards
// that came from another player, which aren't pulls)
function addCards(p, cards, how, out, log = true) {
  utOf(p).cards.push(...cards);
  const set = p.sets.ut_cards ||= [];
  for (const c of cards) if (!set.includes(c.k) && set.length < 2000) set.push(c.k);
  const chase = log ? cards.filter(isChase) : [];
  if (chase.length) {
    profiles.award(p, 'ut_legend', out);
    if (chase.some(c => c.gr >= 99)) profiles.award(p, 'ut_mythic', out);
    const at = new Date().toISOString(), before = pulls(); // (pulls() first, so a first-ever log doesn't count these twice)
    writeJson(PULLS, [...chase.map(c => ({ at, pid: p.id, name: p.name, pack: how, card: { n: c.n, s: c.s, t: c.t, g: c.g, gr: c.gr, ed: c.ed } })), ...before].slice(0, 1000));
  }
}
// whose cards a trade or sale moves (seasonal: this season's), how it's paid, and where the cards go
const bagOf = (p, seasonal) => (seasonal ? seaOf(p) : utOf(p));
const unitOf = seasonal => (seasonal ? 'coins' : 'points');
const giveCards = (p, cards, how, out, seasonal) => (seasonal ? seaOf(p).cards.push(...cards) : addCards(p, cards, how, out, false));
// points (or season coins) from one player to another (a sale: it doesn't count as "earned" for the seller)
function pay(from, to, pts, why, seasonal = false) {
  if (seasonal) { const a = seaOf(from), b = seaOf(to); if (pts > a.coins) throw new Error(`${from.name} doesn't have ${pts.toLocaleString()} coins.`); a.coins -= pts; b.coins += pts; return; }
  if (pts > from.balance) throw new Error(`${from.name} doesn't have ${pts.toLocaleString()} points.`);
  from.ledger.push({ at: new Date().toISOString(), pts: -pts, reason: why.slice(0, 80) }); from.balance -= pts;
  profiles.credit(to, pts, why, { sale: true });
}
const news = (p, text) => { const ut = utOf(p); ut.news = [{ at: new Date().toISOString(), text }, ...(ut.news || [])].slice(0, 30); };
const cardName = c => `${c.n} (${c.s} ${c.t}, ${c.gr})`;
const liveTrade = t => t.status === 'open' || t.status === 'countered';
// a trade going through: the asker gets the card they wanted; the owner gets the points and cards agreed on
function execTrade(t, me, out) {
  const sea = !!t.seasonal, U = unitOf(sea);
  if (sea && t.seasonal !== seasonNow()) throw new Error('That season is over.');
  const A = t.from.pid === me.id ? me : need(t.from.pid), B = t.to.pid === me.id ? me : need(t.to.pid), a = bagOf(A, sea), b = bagOf(B, sea);
  const ask = t.status === 'countered' ? t.ask : { uids: [], pts: t.offer };
  const want = b.cards.find(c => c.u === t.want);
  if (!want) throw new Error(`${B.name} doesn't have ${t.wantCard.n} any more.`);
  if (held(b).has(want.u)) throw new Error(`${t.wantCard.n} is in ${B.name}'s lineup: it has to come out first.`);
  const give = ask.uids.map(u => a.cards.find(c => c.u === u));
  if (give.some(c => !c)) throw new Error(`${A.name} doesn't have all of those cards any more.`);
  if (give.some(c => held(a).has(c.u))) throw new Error(`One of the cards is in ${A.name}'s lineup: it has to come out first.`);
  if (ask.pts > (sea ? a.coins : A.balance)) throw new Error(`${A.name} doesn't have ${ask.pts.toLocaleString()} ${U}.`);
  b.cards = b.cards.filter(c => c !== want); a.cards = a.cards.filter(c => !give.includes(c));
  giveCards(A, [want], 'Trade', A === me ? out.unlocked : [], sea);
  if (give.length) giveCards(B, give, 'Trade', B === me ? out.unlocked : [], sea);
  if (ask.pts) pay(A, B, ask.pts, `Trade: ${want.n} to ${A.name}`, sea);
  t.status = 'done'; t.upd = new Date().toISOString(); t.got = { pts: ask.pts, cards: give };
  const other = A === me ? B : A;
  news(other, `🤝 ${sea ? '🗓️ Season trade' : 'Trade'} done: ${A.name} got ${cardName(want)}, ${B.name} got ${[...give.map(cardName), ask.pts ? `${ask.pts.toLocaleString()} ${U}` : ''].filter(Boolean).join(' + ')}.`);
  profiles.save(other);
}
const permanentOnly = ctx => { if (ctx.mode === 'season') throw new Error("That's for the permanent collection, not seasonal mode."); };

// every action gets (profile, request body, out, ctx): ctx is the mode's cards and money (see ctxOf)
const ACTIONS = {
  team(p, b) {
    const name = String(b.name || '').trim().replace(/\s+/g, ' '), abbr = String(b.abbr || '').trim().toUpperCase();
    if (!name || name.length > 24) throw new Error('Pick a team name between 1 and 24 characters.');
    if (!/^[A-Z0-9]{2,4}$/.test(abbr)) throw new Error('The abbreviation is 2 to 4 letters or numbers.');
    utOf(p).team = { name, abbr };
    if (p.sea) p.sea.team = p.ut.team;
  },
  daily(p, b, out, ctx) {
    const ut = ctx.ut;
    if (ut.daily === today()) throw new Error('Already claimed today. Come back tomorrow.');
    ut.daily = today();
    if (ctx.mode === 'season') ctx.earn(UT.SEASON.daily); else ctx.earn(UT.DAILY, 'Ultimate Team: daily free points', { boost: true });
  },
  open(p, b, out, ctx) {
    const key = b.pack, pack = UT.PACKS[key], ut = ctx.ut;
    if (!pack) throw new Error('No such pack.');
    if (ctx.mode === 'season' && key !== 'starter' && key !== 'season') throw new Error('Seasonal mode only has the starter pack and the Season pack.');
    if (ctx.mode === 'main' && key === 'season') throw new Error('The Season pack is for seasonal mode.');
    if (key === 'starter') { if (ut.starter) throw new Error('The starter pack is only once.'); ut.starter = true; ut.staff = true; }
    else if (key === 'rookie') {
      if (ut.rookie) throw new Error('The Rookie bundle is only once.');
      if (profiles.earnedOf(p) >= profiles.ROOKIE_UNTIL) throw new Error('The Rookie bundle is for new players.');
      ut.rookie = true;
    }
    else if (key === 'staff') { if (ut.staff) throw new Error('The Staff pack is only once.'); ut.staff = true; }
    else ctx.spend(pack.price, `Ultimate Team: ${pack.name}`);
    const cards = UT.openPack(key, ctx.mode === 'season' ? seaPools(ut.n) : pools()).map(c => ({ u: uid(), ...c }));
    ctx.add(cards, pack.name, out.unlocked);
    // open spots in the lineup fill themselves (the whole lineup, after the starter pack; The Gauntlet: the best that fits the budget)
    if (isComp(ut)) { if (key === 'starter') ut.lineup = Object.fromEntries(Object.entries(UT.compBest(ut.cards)).map(([s, c]) => [s, c.u])); }
    else {
      const best = bestLineup(ut);
      if (key === 'starter') ut.lineup = best; else for (const [s] of UT.SLOTS) if (!ut.lineup[s] && best[s] && !Object.values(ut.lineup).includes(best[s])) ut.lineup[s] = best[s];
    }
    if (ctx.mode === 'main') profiles.award(p, 'ut_pack', out.unlocked);
    out.cards = cards;
  },
  // 🏆 a collection's team pack: 1 of its 8 cards + 4 at Standard pack odds
  teampack(p, b, out, ctx) {
    permanentOnly(ctx);
    const col = collections().find(c => c.id === b.id); if (!col) throw new Error('No such collection.');
    ctx.spend(UT.TEAM_PACK.price, `Ultimate Team: ${col.name} pack`);
    const cards = UT.openTeamPack(col, pools()).map(c => ({ u: uid(), ...c }));
    addCards(p, cards, `${col.name} pack`, out.unlocked);
    profiles.award(p, 'ut_pack', out.unlocked);
    out.cards = cards;
  },
  // 🏆 turn a collection in (once): one copy of each of its cards is used up, for points and the star's Mythic edition
  collect(p, b, out, ctx) {
    permanentOnly(ctx);
    const col = collections().find(c => c.id === b.id); if (!col) throw new Error('No such collection.');
    if (p.ut.collected[col.id]) throw new Error(`You've already turned in the ${col.name}.`);
    const inLineup = held(p.ut), used = [];
    for (const need of col.cards) {
      // the set version (from the team pack) or the card it's made from; set versions go first, so a real 99 is kept if possible
      const copies = p.ut.cards.filter(c => UT.baseKey(c.k) === UT.baseKey(need.k) && !c.ed && !used.includes(c)).sort((a, b) => (b.k === need.k) - (a.k === need.k));
      if (!copies.length) throw new Error(`You still need ${need.n} (${need.s}).`);
      const free = copies.find(c => !inLineup.has(c.u));
      if (!free) throw new Error(`${need.n} is in your lineup: swap that card out first (or get a second copy).`);
      used.push(free);
    }
    p.ut.cards = p.ut.cards.filter(c => !used.includes(c));
    p.ut.collected[col.id] = new Date().toISOString();
    profiles.credit(p, UT.COLLECTION_PTS, `Ultimate Team: turned in the ${col.name} collection`);
    const ed = { u: uid(), ...col.edition };
    addCards(p, [ed], `${col.name} collection`, out.unlocked);
    profiles.award(p, 'ut_collection', out.unlocked);
    if (Object.keys(p.ut.collected).length >= 5) profiles.award(p, 'ut_collections_5', out.unlocked);
    out.cards = [ed];
  },
  // ♻️ trade 5 cards of one rarity (Common, Rare or Epic, none in the lineup) for a random card of the next rarity
  tradeup(p, b, out, ctx) {
    permanentOnly(ctx);
    const uids = [...new Set(Array.isArray(b.uids) ? b.uids : [])], inLineup = held(p.ut);
    const cards = uids.map(u => p.ut.cards.find(c => c.u === u)).filter(Boolean);
    if (cards.length !== UT.TRADE_N) throw new Error(`Pick ${UT.TRADE_N} cards to trade.`);
    if (cards.some(c => inLineup.has(c.u))) throw new Error("Cards in your lineup can't be traded.");
    const from = UT.rarityOf(cards[0].gr).key;
    if (cards.some(c => UT.rarityOf(c.gr).key !== from)) throw new Error('All 5 cards have to be the same rarity.');
    if (!UT.TRADE_UP[from]) throw new Error("Only Common, Rare and Epic cards can be traded up.");
    p.ut.cards = p.ut.cards.filter(c => !cards.includes(c));
    const got = { u: uid(), ...UT.tradeUpCard(pools(), from) };
    addCards(p, [got], 'Trade-up', out.unlocked);
    profiles.award(p, 'ut_tradeup', out.unlocked);
    out.cards = [got];
  },
  lineup(p, b, out, ctx) {
    const ut = ctx.ut, compSea = isComp(ut), comp = compSea || (b.which === 'comp' && ctx.mode === 'main'); // the ⚔ competitive lineup: just the eleven players
    const want = b.lineup === 'best' ? (comp ? Object.fromEntries(Object.entries(UT.compBest(ut.cards)).map(([s, c]) => [s, c.u])) : bestLineup(ut)) : b.lineup || {}, lineup = {}, players = new Set();
    for (const [s, g] of comp ? UT.REQUIRED : UT.SLOTS) {
      const u = want[s]; if (!u) continue;
      const c = ut.cards.find(x => x.u === u);
      if (!c || c.g !== g) throw new Error(`That card can't play ${s}.`);
      const pl = c.k.split('|')[0];
      if (players.has(pl)) throw new Error(`${c.n} is already in your lineup.`);
      players.add(pl); lineup[s] = u;
    }
    if (comp && !compSea) ut.comp = lineup; else ut.lineup = lineup;
  },
  sell(p, b, out, ctx) {
    const ut = ctx.ut, inLineup = held(ut), uids = new Set(Array.isArray(b.uids) ? b.uids : []);
    const sold = ut.cards.filter(c => uids.has(c.u) && !inLineup.has(c.u));
    if (!sold.length) throw new Error('Nothing to sell (cards in your lineup can\'t be sold).');
    ut.cards = ut.cards.filter(c => !sold.includes(c));
    const pts = sold.reduce((a, c) => a + UT.sellValue(c, ctx.mode === 'season' ? ut.n : 0), 0);
    ctx.earn(pts, `Ultimate Team: sold ${sold.length} card${sold.length > 1 ? 's' : ''}`, { sale: true });
  },
  queue(p, b, out, ctx) {
    const q = readJson(QUEUE, []).filter(e => !(e.pid === p.id && !!e.seasonal === (ctx.mode === 'season'))); // one open game per mode
    if (!b.cancel) {
      const ut = ctx.ut, sn = ctx.mode === 'season' ? ut.n : 0;
      // ⚔ a competitive game: your competitive lineup, double points for both sides (permanent mode only)
      const competitive = !sn && !!b.competitive, err = competitive ? UT.compCheck(cardsOf(ut, 'comp')) : !ready(ut) && notReady(ut);
      if (err) throw new Error(err);
      if (!sn) (p.prefs ||= {}).competitive = competitive;
      // ⚖️ a balanced game: no game plans for either side (marked on the queue, so the challenger skips the plan screen too)
      const balanced = !!b.balanced, live = !!b.live; // 🎮 live: both players make the calls
      if (live && sn && !UT.seasonPlan(sn).livePvp) throw new Error('Live games against players come to seasonal mode in Season 2.');
      (p.prefs ||= {}).balanced = balanced;
      q.push({ qid: uid(), at: new Date().toISOString(), ...side(p, ut, competitive ? 'comp' : 'main'), balanced, competitive, ...(live ? { live } : {}), ...(sn ? { seasonal: sn } : {}), tactics: balanced ? { ...UT.DEFAULT_PLAN } : planFrom(p, b) }); // the game plan stays secret until the game
    }
    writeJson(QUEUE, q);
  },
  challenge(p, b, out, ctx) {
    const q = readJson(QUEUE, []), e = q.find(x => x.qid === b.qid);
    if (!e) throw new Error('That game is gone: someone else may have challenged it first.');
    if (e.pid === p.id) throw new Error('You can\'t challenge your own team.');
    const seasonal = ctx.mode === 'season';
    if (!!e.seasonal !== seasonal || (seasonal && e.seasonal !== ctx.ut.n)) throw new Error(seasonal ? "That's a permanent-mode game." : "That's a seasonal game: switch to seasonal mode to play it.");
    const ut = ctx.ut, err = e.competitive ? UT.compCheck(cardsOf(ut, 'comp')) : !ready(ut) && notReady(ut);
    if (err) throw new Error(err);
    const seed = Math.floor(Math.random() * 2 ** 31), home = { ...e }, away = { ...side(p, ut, e.competitive ? 'comp' : 'main'), tactics: e.balanced ? { ...UT.DEFAULT_PLAN } : planFrom(p, b) };
    delete home.qid;
    if (e.live) { // 🎮 the host has to say they're there first
      if (pvpBusy(p.id)) throw new Error("You're already in a live game.");
      if (pvpBusy(e.pid)) throw new Error("They're in a live game right now. Try again when it's over.");
      const G = { id: uid() + uid(), at: new Date().toISOString(), seasonal: seasonal ? e.seasonal : 0, balanced: !!e.balanced, competitive: !!e.competitive, status: 'wait', clock: true, by: Date.now() + PVP_READY, home, away, seed, moments: UT.liveMoments(seed, true), i: 0, picks: {}, misses: { home: 0, away: 0 }, done: [], extras: [] };
      savePvp(g => { g[G.id] = G; });
      writeJson(QUEUE, q.filter(x => x !== e));
      out.pvp = pvpOf(p.id);
      return;
    }
    const sim = { ...UT.simGame(home, away, seed), ...(e.balanced ? { balanced: true } : {}), ...(e.competitive ? { competitive: true } : {}), ...(seasonal ? { seasonal: e.seasonal } : {}) };
    const game = settlePvp({ gid: uid() + uid(), at: new Date().toISOString(), seed, home, away, ...sim }, p, out);
    writeJson(QUEUE, q.filter(x => x !== e));
    out.game = game;
  },
  // 🎮 a live game against a player ({ id?, act }): 'ready' / 'decline' (the host, or the challenger backing out), 'toss' { call:
  // heads | tails } (the challenger), 'choose' { pick: ball | last } (who won it), 'call' { call, i }, 'pause' (no clock from here:
  // come back any time), 'auto' (the rest of your calls are picked for you), 'leave' (done looking at the result)
  pvp(p, b, out) {
    const all = readJson(PVP, {}), G = b.id ? (all[b.id] && inGame(all[b.id], p.id) ? all[b.id] : null) : primaryGame(all, p.id); if (!G) throw new Error('That live game is over.');
    const me = G.home.pid === p.id ? 'home' : 'away', is = s => { if (G.status !== s) throw new Error({ wait: 'Waiting for the host.', toss: 'The coin toss is first.', choose: 'The coin toss is first.', play: 'The game has started.', done: 'That game is over.' }[G.status]); };
    if (b.act === 'decline') { is('wait'); delete all[G.id]; writeJson(PVP, all); if (me === 'away') requeue(G); return; }
    else if (b.act === 'ready') { is('wait'); if (me !== 'home') throw new Error('Waiting for the host.'); G.status = 'toss'; G.by = Date.now() + PVP_TOSS; }
    else if (b.act === 'toss') { is('toss'); if (me !== 'away') throw new Error('The challenger calls it.'); flip(G, b.call === 'tails' ? 'tails' : 'heads'); }
    else if (b.act === 'choose') { is('choose'); if (G.toss.winner !== me) throw new Error('They won the toss.'); kickoff(G, b.pick === 'last' ? 'last' : 'ball'); }
    else if (b.act === 'leave') { is('done'); (G.left ||= []).push(p.id); if (G.left.length > 1) delete all[G.id]; }
    else {
      is('play');
      if (b.act === 'pause') { G.clock = false; G.by = slowBy(G); }
      else if (b.act === 'auto') { G.misses[me] = 99; runPvp(G, p, out); }
      else {
        if (+b.i !== G.i) throw new Error('That play is over.');
        const m = G.moments[G.i], off = m.off === me;
        if (G.picks[me]) throw new Error("You've made your call.");
        if (m.first !== me && !G.picks[m.first]) throw new Error('The other team calls first on this one.');
        if (!UT.callsFor(m, off).includes(b.call)) throw new Error("That call isn't one of the options.");
        G.picks[me] = b.call; G.misses[me] = 0; G.by = nextBy(G);
        runPvp(G, p, out);
      }
    }
    writeJson(PVP, all);
  },
  seen(p, b, out, ctx) { ctx.ut.unseen = ctx.ut.unseen.filter(g => g !== b.gid); },
  // 🤖 a game against a bot: played right away, not listed with the results. A win pays that bot's flat amount
  // (UT.BOTS[level].pay: 10, 20, 30 or 50), with no limit. In seasonal mode it pays coins and XP.
  // 🎮 b.live: a live game instead, played a call at a time with the "live" action (one at a time per mode; asking for
  // another while one is going just brings it back)
  bot(p, b, out, ctx) {
    const B = UT.BOTS[b.level]; if (!B) throw new Error('No such bot.');
    const ut = ctx.ut, only = ctx.mode === 'season' ? UT.seasonPlan(ut.n).mods.bots : null;
    if (only && !only.includes(b.level)) throw new Error('This season only has the Hall of Famers bot.');
    if (!ready(ut)) throw new Error(notReady(ut));
    if (b.live && ut.live) { out.live = livePublic(ut.live); return; }
    const bot = UT.makeBot(pools(), b.level), seed = Math.floor(Math.random() * 2 ** 31);
    const home = { ...side(p, ut), tactics: planFrom(p, b) }, away = { pid: null, ...bot };
    if (b.live) {
      ut.live = newLive(b.level, home, away, seed);
      out.live = livePublic(ut.live);
      return;
    }
    settleBot(p, ut, ctx, b.level, home, away, seed, UT.simGame(home, away, seed), null, out);
  },
  // 🎮 a call at the current moment of the live game ({ call }), or { sim: true } to let the rest play out on random calls
  live(p, b, out, ctx) {
    const ut = ctx.ut, L = ut.live; if (!L) throw new Error('No live game going. Start one from the 🤖 Bots tab.');
    const step = call => {
      const m = L.moments[L.i], mine = m.off === 'home';
      if (!UT.callsFor(m, mine).includes(call)) throw new Error("That call isn't one of the options.");
      playMoment(L, mine ? call : m.bot, mine ? m.bot : call);
      prepMoment(L);
    };
    if (b.sim) while (L.i < L.moments.length) { const m = L.moments[L.i], c = m.off === 'home' ? m.oc : m.dc; step(c[Math.floor(Math.random() * c.length)]); }
    else { if (b.i !== undefined && +b.i !== L.i) throw new Error('That play is over.'); step(String(b.call || '')); }
    out.result = seenBy(L.done[L.done.length - 1], 'home');
    if (L.i < L.moments.length) { out.live = livePublic(L); return; }
    // the end: the whole game with every call in it, paid like a bot game × UT.LIVE.mult (or it's the Super Bowl of a schedule run)
    const sim = UT.simGame(L.home, L.away, L.seed, { live: { scale: UT.LIVE.scale, extras: L.extras, final: true } });
    delete ut.live;
    if (L.sb) {
      out.game = { gid: null, at: new Date().toISOString(), seed: L.seed, home: L.home, away: L.away, ...sim, bot: L.level, sb: true, live: true, moments: L.done.map(d => seenBy(d, 'home')), reward: 0, ...(ctx.mode === 'season' ? { seasonal: ut.n } : {}) };
      endRun(p, ut, ctx, L.sb, sim, out);
      return;
    }
    settleBot(p, ut, ctx, L.level, L.home, L.away, L.seed, sim, L.done.map(d => seenBy(d, 'home')), out);
  },
  // 🏪 put a card on the market ({ uid, price }): it leaves your collection until it sells or you take it back. Permanent:
  // Legendary and Mythic, for points. Seasonal: Epic and up, for this season's coins (gone when the season ends).
  list(p, b, out, ctx) {
    const sea = ctx.mode === 'season', ut = ctx.ut, c = ut.cards.find(x => x.u === b.uid), price = Math.round(Number(b.price)), U = unitOf(sea);
    if (!c) throw new Error("That card isn't in your collection.");
    if (held(ut).has(c.u)) throw new Error('Take it out of your lineups first.');
    const r = UT.rarityOf(c.gr), ok = sea ? SEA_MARKET_RARITIES : MARKET_RARITIES;
    if (!ok.includes(r.key)) throw new Error(`Only ${sea ? 'Epic, Legendary and Mythic' : 'Legendary and Mythic'} cards go on the market. Trade the rest with 🤝 trade offers.`);
    const min = UT.sellValue(c, sea ? ut.n : 0);
    if (!(price >= min && price <= MAX_PRICE)) throw new Error(`Price it between ${min} and ${MAX_PRICE.toLocaleString()} ${U}.`);
    const m = readJson(MARKET, []), mine = m.filter(x => x.pid === p.id && (sea ? x.seasonal === ut.n : !x.seasonal));
    if (mine.length >= MAX_LISTINGS) throw new Error(`You can have ${MAX_LISTINGS} cards on the market at once.`);
    ut.cards = ut.cards.filter(x => x !== c);
    writeJson(MARKET, [{ id: uid(), at: new Date().toISOString(), pid: p.id, name: p.name, card: c, price, ...(sea ? { seasonal: ut.n } : {}) }, ...m]);
  },
  unlist(p, b, out, ctx) {
    const m = readJson(MARKET, []), x = m.find(l => l.id === b.id && l.pid === p.id); if (!x) throw new Error('That listing is gone.');
    bagOf(p, !!x.seasonal).cards.push(x.card);
    writeJson(MARKET, m.filter(l => l !== x));
  },
  buy(p, b, out, ctx) {
    const m = readJson(MARKET, []), x = m.find(l => l.id === b.id); if (!x) throw new Error('That card just sold (or was taken off the market).');
    const sea = !!x.seasonal;
    if (sea !== (ctx.mode === 'season')) throw new Error(sea ? "That's a seasonal card: buy it in seasonal mode." : "That's a permanent card: buy it in permanent mode.");
    if (x.pid === p.id) throw new Error("That's your own listing.");
    const seller = need(x.pid);
    pay(p, seller, x.price, `Market: ${x.card.n} from ${seller.name} to ${p.name}`, sea);
    writeJson(MARKET, m.filter(l => l !== x));
    giveCards(p, [x.card], 'Market', out.unlocked, sea);
    news(seller, `🏪 ${p.name} bought your ${sea ? 'season card ' : ''}${cardName(x.card)} for ${x.price.toLocaleString()} ${unitOf(sea)}.`);
    profiles.save(seller);
    out.cards = [x.card];
  },
  // 🤝 ask a player for one of their cards ({ to, uid, pts? }: an optional offer they can just accept). Seasonal mode: one of
  // their season cards, for coins.
  trade(p, b, out, ctx) {
    const sea = ctx.mode === 'season', U = unitOf(sea);
    if (b.to === p.id) throw new Error("That's your own card.");
    const q = need(b.to), qb = bagOf(q, sea), c = qb.cards.find(x => x.u === b.uid), pts = Math.max(0, Math.round(Number(b.pts) || 0));
    if (!c) throw new Error(`${q.name} doesn't have that card any more.`);
    if (held(qb).has(c.u)) throw new Error(`${q.name} has ${c.n} in a lineup, so it can't be traded right now.`);
    if (pts > ctx.balance()) throw new Error(`You only have ${ctx.balance().toLocaleString()} ${U}.`);
    const T = readJson(TRADES, []);
    if (T.some(t => liveTrade(t) && t.from.pid === p.id && t.want === c.u)) throw new Error('You already asked for that card.');
    if (T.filter(t => liveTrade(t) && t.from.pid === p.id).length >= MAX_OPEN) throw new Error(`You can have ${MAX_OPEN} trade requests open at once.`);
    const at = new Date().toISOString();
    writeJson(TRADES, [{ id: uid(), at, upd: at, from: { pid: p.id, name: p.name }, to: { pid: q.id, name: q.name }, want: c.u, wantCard: c, offer: pts, status: 'open', ...(sea ? { seasonal: ctx.ut.n } : {}) }, ...T].slice(0, 400));
  },
  // 🤝 answer a trade ({ id, act, uids?, pts? }). The card's owner: accept (the points offered), counter (the cards and/or
  // points they want from the asker) or decline. The asker: accept or decline a counter, or cancel.
  tradeact(p, b, out, ctx) {
    const T = readJson(TRADES, []), t = T.find(x => x.id === b.id);
    if (!t || !liveTrade(t)) throw new Error('That trade is closed.');
    if (!!t.seasonal !== (ctx.mode === 'season')) throw new Error(t.seasonal ? "That's a seasonal trade: answer it in seasonal mode." : "That's a permanent trade: answer it in permanent mode.");
    const owner = t.to.pid === p.id, asker = t.from.pid === p.id, at = new Date().toISOString();
    if (!owner && !asker) throw new Error("That's not your trade.");
    if (owner && b.act === 'accept') { if (t.status !== 'open' || !t.offer) throw new Error('There are no points offered to accept: counter with what you want.'); execTrade(t, p, out); }
    else if (owner && b.act === 'counter') {
      const A = need(t.from.pid), ab = bagOf(A, !!t.seasonal), uids = [...new Set(Array.isArray(b.uids) ? b.uids : [])], pts = Math.max(0, Math.round(Number(b.pts) || 0));
      const cards = uids.map(u => ab.cards.find(c => c.u === u));
      if (cards.some(c => !c)) throw new Error(`${A.name} doesn't have all of those cards.`);
      if (cards.some(c => held(ab).has(c.u))) throw new Error(`Some of those cards are in ${A.name}'s lineup.`);
      if (!cards.length && !pts) throw new Error('Ask for at least one card or some points.');
      if (cards.length > 5) throw new Error('Ask for up to 5 cards.');
      Object.assign(t, { status: 'countered', ask: { uids, pts }, askCards: cards, upd: at });
    }
    else if (asker && b.act === 'accept') { if (t.status !== 'countered') throw new Error(`${t.to.name} hasn't answered yet.`); execTrade(t, p, out); }
    else if (b.act === 'decline' || b.act === 'cancel') Object.assign(t, { status: owner ? 'declined' : 'cancelled', upd: at });
    else throw new Error('Unknown trade answer.');
    writeJson(TRADES, T);
  },
  // 📅 one schedule run a day with your lineup, on a real franchise's schedule
  // (seasonal mode from Season 2: half the points as coins, and a quarter as XP)
  season(p, b, out, ctx) {
    const ut = ctx.ut, L = league(), sea = ctx.mode === 'season';
    if (sea && !UT.seasonPlan(ut.n).schedule) throw new Error('📅 Schedule runs come to seasonal mode from Season 2.');
    if (ut.seasonDay === today()) throw new Error("You've played today's season. The next one is tomorrow.");
    if (!ready(ut)) throw new Error(notReady(ut));
    const teams = L.teams.map(x => x.t).filter(t => L.sched[t]?.length), F = teams[Math.floor(Math.random() * teams.length)]; // a random team's schedule
    if (!F) throw new Error("This season's schedule isn't in yet.");
    if (ut.live) throw new Error(ut.live.sb ? 'Your Super Bowl is waiting: finish it in 🤖 Bots first.' : 'Finish your live bot game first (🤖 Bots).');
    const roll = sea && UT.seasonPlan(ut.n).mods.schedule === 'roll', run = (ut.runs = (ut.runs || 0) + 1), seed = () => Math.floor(Math.random() * 2 ** 31);
    // 🌈 Mythic Madness: everyone's third run is a perfect season; the others are a high roll (10+ wins against boosted teams)
    let s;
    if (roll && run === 3) s = UT.simSeason(cardsOf(ut), L, F, seed(), { perfect: true });
    else for (let k = 0; k < 40; k++) { s = UT.simSeason(cardsOf(ut), L, F, seed(), { sb: 'live', handicap: roll ? Math.max(0, UT.ratings(cardsOf(ut)).ppg - UT.ratings(cardsOf(ut)).pa - 13) : UT.schedHandicap(cardsOf(ut)) }); if (!roll || s.wins >= 10) break; }
    ut.seasonDay = today();
    s = { at: new Date().toISOString(), team: ut.team, name: L.teams.find(x => x.t === F)?.name, ...s };
    if (!s.pending) return endRun(p, ut, ctx, s, null, out);
    // 🏆 the Super Bowl is a live game against a bot standing in for the other team; the run is settled when it ends
    const opp = s.post[s.post.length - 1].opp, nm = L.teams.find(x => x.t === opp), level = roll ? 'hard' : UT.sbLevel(cardsOf(ut)), bot = UT.makeBot(pools(), level);
    ut.seasons = [s, ...ut.seasons].slice(0, 20);
    ut.live = { ...newLive(level, { ...side(p, ut), tactics: UT.planOf(p.prefs?.tactics) }, { pid: null, ...bot, name: nm?.name || opp, team: nm?.name || opp, abbr: opp }, seed()), sb: s };
    out.season = s; out.live = livePublic(ut.live);
  },
};
// a schedule run's end (sim: its live Super Bowl): the result and what it pays
function endRun(p, ut, ctx, s, sim, out) {
  const sea = ctx.mode === 'season';
  if (sim) s = UT.finishRun({ ...s, post: [...s.post.slice(0, -1), { ...s.post[s.post.length - 1], us: sim.hs, them: sim.as, w: sim.winner === 'home', ot: sim.ot, pending: false, live: true }] });
  const lost = s.post.find(g => !g.w), recStr = `${s.wins}-${s.losses}${s.ties ? '-' + s.ties : ''}`;
  const how = s.perfect ? 'a perfect season' : s.champ ? 'Super Bowl champs' : lost ? `out in the ${lost.round}` : 'missed the playoffs';
  const coins = sea ? Math.round(s.reward / 2) : undefined, rec = { ...s, ...(sea ? { coins } : {}) };
  ut.seasons = [rec, ...ut.seasons.filter(x => x.at !== s.at)].slice(0, 20);
  out.season = rec;
  if (sea) { ctx.earn(coins); out.xp = addXp(p, ut, UT.seasonPlan(ut.n).xp.run + Math.round(s.reward / 4), out.unlocked); return; }
  if (s.champ) ut.titles++;
  profiles.credit(p, s.reward, `Ultimate Team season: ${recStr}, ${how}`, { boost: true });
  profiles.award(p, 'ut_season', out.unlocked);
  if (s.champ) profiles.award(p, 'ut_ring', out.unlocked);
  if (s.perfect) profiles.award(p, 'ut_perfect', out.unlocked);
}
// a finished bot game (moments: a 🎮 live game's calls, which pays UT.LIVE.mult × and gives that much XP)
function settleBot(p, ut, ctx, level, home, away, seed, sim, moments, out) {
  const B = UT.BOTS[level], won = sim.winner === 'home', mult = moments ? UT.LIVE.mult : 1;
  if (ut.bot.day !== today()) { ut.bot.day = today(); ut.bot.pts = 0; ut.bot.wins = 0; ut.bot.losses = 0; }
  let reward = 0, capped = 0;
  const rec = (ut.bot.rec[level] ||= { w: 0, l: 0 }); rec[won ? 'w' : 'l']++;
  // from Season 2, only the first BOT_CAP bot wins (and, for XP, losses) of a day pay
  const plan = ctx.mode === 'season' ? UT.seasonPlan(ut.n) : null, cap = plan?.botCap;
  if (!won) ut.bot.losses = (ut.bot.losses || 0) + 1;
  if (won) {
    ut.bot.wins = (ut.bot.wins || 0) + 1;
    if (!cap || ut.bot.wins <= cap) { reward = ctx.earn(UT.botPay(home.cards, level) * mult, `Ultimate Team${moments ? ' 🎮' : ''}: beat the ${B.name} bot ${sim.hs}-${sim.as}`, { boost: true }); ut.bot.pts += reward; }
    else capped = cap;
  }
  if (plan) { if (!cap || (won ? ut.bot.wins : ut.bot.losses) <= cap) out.xp = addXp(p, ut, (won ? plan.xp.botWin : plan.xp.botLoss) * mult, out.unlocked); }
  else if (won && level === 'hard') profiles.award(p, 'ut_bot_hard', out.unlocked);
  out.game = { gid: null, at: new Date().toISOString(), seed, home, away, ...sim, bot: level, reward, ...(capped ? { capped } : {}), ...(moments ? { live: true, moments } : {}), ...(ctx.mode === 'season' ? { seasonal: ut.n } : {}) };
}
const newLive = (level, home, away, seed) => prepMoment({ v: 2, level, seed, at: new Date().toISOString(), home, away, moments: UT.liveMoments(seed), i: 0, done: [], extras: [] });
// a live game so far (bot or player): the scoring before the current moment, never after it
const liveSim = L => UT.simGame(L.home, L.away, L.seed, { live: { scale: UT.LIVE.scale, extras: L.extras } });
const before = (p, m) => p.q < m.q || (p.q === m.q && p.t > m.t);
function scoreAt(L, m) { const shown = liveSim(L).log.filter(p => before(p, m)), x = shown[shown.length - 1] || { h: 0, a: 0 }; return { h: x.h, a: x.a, diff: x.h - x.a, shown }; }
const team = (L, k) => ({ cards: L[k].cards, abbr: L[k].abbr, team: k }), other = k => (k === 'home' ? 'away' : 'home');
// a bot game's next moment: who has the ball (the last one), the bot's hidden call and your 🔎 read of it (set once, so a refresh shows the same)
function prepMoment(L) {
  const m = L.moments[L.i]; if (!m) return L;
  if (!m.off) m.off = UT.lastBall(scoreAt(L, m).diff);
  if (!m.bot) { const mine = m.off === 'home', menu = mine ? m.dc : m.oc; m.bot = UT.botCall(menu, L.away.cards); m.read = UT.liveRead(m.bot, menu, mine, L.home.cards); }
  return L;
}
// both calls are in: what happens
function playMoment(L, o, d) {
  const m = L.moments[L.i], r = UT.liveResolve(m, o, d, team(L, m.off), team(L, other(m.off)));
  L.extras.push(...r.extras);
  L.done.push({ kind: m.kind, q: m.q, t: m.t, ball: m.off, off: r.off, def: r.def, ok: r.ok, odds: r.odds, tier: r.tier, vs: r.vs, text: r.text, perks: r.perks, ...(m.read ? { read: m.read, readOk: m.read === (m.off === reader(L, m) ? r.def : r.off), reader: reader(L, m) } : {}) });
  L.i++;
}
const reader = (L, m) => (L.level ? 'home' : other(m.first));
// a finished moment from one team's side: good for them or not, and their chance
const LEAD = { mine: { great: '💥 Big play!', good: '✅ It works.', bad: '🛑 Stopped.', dis: '💀 Disaster.' }, theirs: { great: '💥 They break a big one.', good: '❌ Their play works.', bad: '✅ You stop them.', dis: '🎉 You blow it up!' } };
const seenBy = (d, k) => ({ ...d, text: `${LEAD[d.ball === k ? 'mine' : 'theirs'][d.tier] || ''} ${d.text}`.trim(), good: d.ok === null ? null : (d.ball === k) === d.ok, odds: d.odds == null ? null : d.ball === k ? d.odds : 100 - d.odds, mine: d.ball === k, ...(d.reader && d.reader !== k ? { read: undefined, readOk: undefined } : {}) });
function momentView(L, k) {
  const m = L.moments[L.i], s = scoreAt(L, m), M = UT.MOMENTS[m.kind], off = m.off === k, info = x => ({ name: x.name, team: x.team, abbr: x.abbr, ovr: x.ovr });
  return { me: k, home: info(L.home), away: info(L.away), cards: { home: L.home.cards, away: L.away.cards },
    plays: s.shown.map(({ team, text, when, h, a, note }) => ({ team, text, when, h, a, note: note === '🎮' ? '🎮' : undefined })), h: s.h, a: s.a, done: L.done.map(d => seenBy(d, k)),
    moment: { i: L.i, n: L.moments.length, q: m.q, t: m.t, kind: m.kind, side: off ? 'off' : 'def', name: M.name, text: off ? M.text : M.dtext, calls: UT.callsFor(m, off), opp: off ? m.dc : m.oc,
      read: m.read && reader(L, m) === k ? { call: UT.CALLS[m.read] ? m.read : null, look: UT.LOOKS[m.read] || 'The kicking team is coming on', odds: Math.round(100 * UT.readOdds(off, L[k].cards)), by: L[k].cards[off ? 'QB' : 'LB']?.n || 'your backup' } : null } };
}
const livePublic = L => ({ ...momentView(L, 'home'), level: L.level, at: L.at, sb: !!L.sb });

// ---------- 🎮 live games against players (livegames.json) ----------
// wait: the challenger is in, the host has PVP_READY to say they're there. toss / choose: the challenger calls the coin, the
// winner takes the ball first or the last drive. play: each call has PVP_TURN while the clock is on. When someone pauses, or
// a call doesn't come, the clock goes off for good: the game is saved and each player calls whenever they're back (they can be
// in other games meanwhile). A saved game where a call doesn't come for PVP_SLOW gets it picked at random, so it always finishes.
const PVP_READY = 3 * 60e3, PVP_TOSS = 60e3, PVP_TURN = 75e3, PVP_SLOW = 3 * 864e5;
const inGame = (g, pid) => (g.home.pid === pid || g.away.pid === pid) && !(g.left || []).includes(pid);
const slow = g => g.status === 'play' && !g.clock;
const pvpBusy = pid => Object.values(readJson(PVP, {})).some(g => g.status !== 'done' && !slow(g) && inGame(g, pid));
function savePvp(fn) { const all = readJson(PVP, {}); fn(all); writeJson(PVP, all); }
// the game to show a player right away: one starting or on the clock, or a result they haven't seen
const primaryGame = (all, pid) => { const l = Object.values(all).filter(g => inGame(g, pid) && !slow(g)); return l.find(g => g.status !== 'done') || l[0] || null; };
// a saved game's next deadline (a seasonal one has to finish before its season does)
const slowBy = G => Math.min(Date.now() + PVP_SLOW, G.seasonal ? Math.max(Date.now(), span(G.seasonal).ends - 30 * 60e3) : Infinity);
const nextBy = G => (G.clock ? Date.now() + PVP_TURN : slowBy(G));
// the challenger backed out: the host's team goes back on the queue
function requeue(G) { const { tactics, ...h } = G.home; writeJson(QUEUE, [...readJson(QUEUE, []), { qid: uid(), ...h, tactics }]); }
// 🪙 the toss, and the choice: the ball first, or the last drive (it alternates, so it's the same thing as the ball second)
function flip(G, call) { const result = Math.random() < 0.5 ? 'heads' : 'tails'; G.toss = { call, result, winner: call === result ? 'away' : 'home' }; G.status = 'choose'; G.by = Date.now() + PVP_TOSS; }
function kickoff(G, pick) {
  const opener = pick === 'ball' ? G.toss.winner : other(G.toss.winner);
  G.toss.pick = pick;
  if (G.moments[0].off !== opener) for (const m of G.moments) { m.off = other(m.off); m.first = other(m.first); }
  G.status = 'play'; G.by = nextBy(G);
}
// play every moment whose calls are in
function runPvp(G, p, out) {
  while (G.status === 'play') {
    const m = G.moments[G.i], second = other(m.first), turn = !G.picks[m.first] ? m.first : !G.picks[second] ? second : null;
    // the first call is in: the other side gets its read
    if (G.picks[m.first] && !m.read) m.read = UT.liveRead(G.picks[m.first], m.first === m.off ? m.oc : m.dc, second === m.off, G[second].cards);
    if (turn) {
      if (G.misses[turn] < 99) {
        if (Date.now() < G.by) return;
        if (G.clock) { G.clock = false; G.by = slowBy(G); continue; } // nobody called it in time: the game is saved, with no clock
      }
      const menu = m.off === turn ? m.oc : m.dc; G.picks[turn] = menu[Math.floor(Math.random() * menu.length)]; G.misses[turn] = 99; G.by = nextBy(G);
    }
    if (!G.picks.home || !G.picks.away) continue;
    playMoment(G, G.picks[m.off], G.picks[other(m.off)]);
    G.picks = {}; G.by = nextBy(G);
    if (G.i < G.moments.length) continue;
    const sim = UT.simGame(G.home, G.away, G.seed, { live: { scale: UT.LIVE.scale, extras: G.extras, final: true } });
    const game = settlePvp({ gid: uid() + uid(), at: new Date().toISOString(), seed: G.seed, home: G.home, away: G.away, ...sim, live: true, moments: G.done, ...(G.balanced ? { balanced: true } : {}), ...(G.competitive ? { competitive: true } : {}), ...(G.seasonal ? { seasonal: G.seasonal } : {}) }, p, out);
    Object.assign(G, { status: 'done', gid: game.gid, ended: Date.now(), xp: game.xps });
  }
}
// games nobody is moving along: hosts who never showed up, coins nobody called, overdue calls, results nobody came back for (a
// week), and games of a season that ended
function tickPvp() {
  const all = readJson(PVP, {}), now = Date.now(), cur = seasonNow(); let changed = false;
  for (const G of Object.values(all)) {
    if ((G.seasonal && G.seasonal !== cur && G.status !== 'done') || (G.status === 'wait' && now > G.by) || (G.status === 'done' && now - G.ended > 7 * 864e5)) { delete all[G.id]; changed = true; continue; }
    if (now < G.by || G.status === 'done' || G.status === 'wait') continue;
    changed = true;
    if (G.status === 'toss') flip(G, 'heads');
    else if (G.status === 'choose') kickoff(G, 'ball');
    else runPvp(G, null, { unlocked: [] });
  }
  if (changed) writeJson(PVP, all);
}
// a player's live game as they see it (id: a saved one): never the other team's call before both are in
function pvpOf(pid, id) {
  const all = readJson(PVP, {}), G = id ? (all[id] && inGame(all[id], pid) ? all[id] : null) : primaryGame(all, pid); if (!G) return null;
  const k = G.home.pid === pid ? 'home' : 'away', base = { id: G.id, status: G.status, seasonal: G.seasonal, clock: G.clock, toss: G.toss || null, me: k, opp: { name: G[other(k)].name, team: G[other(k)].team, ovr: G[other(k)].ovr }, cards: { home: G.home.cards, away: G.away.cards }, left: Math.max(0, G.by - Date.now()) };
  if (['wait', 'toss', 'choose'].includes(G.status)) return base;
  if (G.status === 'done') return { ...base, gid: G.gid, xp: G.xp?.[k] || null, result: seenBy(G.done[G.done.length - 1], k) };
  return { ...base, ...momentView(G, k), id: G.id, status: 'play', seasonal: G.seasonal, left: base.left, yourTurn: turnOf(G) === k, first: G.moments[G.i].first === k, picked: G.picks[k] || null, auto: G.misses[k] >= 99 };
}
const turnOf = G => { const m = G.moments[G.i]; return !G.picks[m.first] ? m.first : other(m.first); };
// the saved games a player can come back to
const pvpGames = pid => Object.values(readJson(PVP, {})).filter(g => slow(g) && inGame(g, pid)).map(G => {
  const k = G.home.pid === pid ? 'home' : 'away', s = scoreAt(G, G.moments[G.i]);
  return { id: G.id, opp: G[other(k)].name, seasonal: G.seasonal, yourTurn: turnOf(G) === k, us: k === 'home' ? s.h : s.a, them: k === 'home' ? s.a : s.h, i: G.i, n: G.moments.length, left: Math.max(0, G.by - Date.now()) };
});
// a game between players is over, simmed or live: records, points (or coins and XP), cards, 🏆 for both. me: the profile in hand
// (saved by the caller); the other one (or both) is loaded and saved here. Live games pay double, like competitive ones.
function settlePvp(game, me, out) {
  const { home, away, seasonal } = game, gp = seasonal ? seaPools(seasonal) : pools(); // (a seasonal game's cards follow the season's rules)
  // 🎁 a card for each side (better odds for the winner); the host's shows up in the replay. Seasonal games give seasonal cards.
  const reward = { home: { u: uid(), ...UT.gameCard(gp, game.winner === 'home') }, away: { u: uid(), ...UT.gameCard(gp, game.winner === 'away') } }, mult = game.live ? UT.LIVE.mult : 1, xps = {};
  game.reward = reward;
  writeJson(path.join(GDIR, game.gid + '.json'), game);
  writeJson(GAMES, [summaryOf(game), ...readJson(GAMES, [])].slice(0, KEEP_GAMES));
  for (const mine of ['home', 'away']) {
    const pid = game[mine].pid, pr = me?.id === pid ? me : profiles.load(pid), list = pr === me ? out.unlocked : [], won = game.winner === mine, them = mine === 'home' ? away : home;
    if (!pr) continue;
    utOf(pr);
    const us = mine === 'home' ? game.hs : game.as, opp = mine === 'home' ? game.as : game.hs;
    if (seasonal) {
      const sea = seaOf(pr);
      sea.rec[won ? 'w' : 'l']++; sea.rec.pf = (sea.rec.pf || 0) + us; sea.rec.pa = (sea.rec.pa || 0) + opp;
      sea.coins += (won ? UT.SEASON.win : UT.SEASON.loss) * mult;
      xps[mine] = addXp(pr, sea, (won ? UT.SEASON.xp.win : UT.SEASON.xp.loss) * mult, list);
      sea.cards.push(reward[mine]);
    } else {
      const rec = pr.ut.rec; rec[won ? 'w' : 'l']++; rec.pf = (rec.pf || 0) + us; rec.pa = (rec.pa || 0) + opp;
      profiles.credit(pr, (won ? UT.REWARD.win : UT.REWARD.loss) * Math.max(mult, game.competitive ? UT.COMP.mult : 1), `Ultimate Team${game.live ? ' 🎮' : game.competitive ? ' ⚔' : ''}: ${won ? 'beat' : 'lost to'} ${them.team} ${Math.max(us, opp)}-${Math.min(us, opp)}`, { boost: true });
      if (won) {
        pr.counters.ut_wins = (pr.counters.ut_wins || 0) + 1;
        profiles.award(pr, 'ut_win', list);
        if (opp === 0) profiles.award(pr, 'ut_shutout', list);
        if (game.comeback >= 14) profiles.award(pr, 'ut_comeback', list);
      }
      profiles.checkGoals(pr, list);
      addCards(pr, [reward[mine]], 'Game reward', list);
    }
    if (mine === 'home' && !game.live) { const hu = seasonal ? seaOf(pr) : pr.ut; hu.unseen = [game.gid, ...hu.unseen].slice(0, 20); }
    if (pr === me) { if (xps[mine]) out.xp = xps[mine]; } else profiles.save(pr);
  }
  return { ...game, xps };
}
const summaryOf = g => ({ gid: g.gid, at: g.at, hs: g.hs, as: g.as, ot: g.ot, winner: g.winner, ...(g.balanced ? { balanced: true } : {}), ...(g.competitive ? { competitive: true } : {}), ...(g.live ? { live: true } : {}), ...(g.seasonal ? { seasonal: g.seasonal } : {}),
  home: { pid: g.home.pid, name: g.home.name, team: g.home.team, abbr: g.home.abbr, ovr: g.home.ovr },
  away: { pid: g.away.pid, name: g.away.name, team: g.away.team, abbr: g.away.abbr, ovr: g.away.ovr } });

//   GET  /api/ut[/<id>][?mode=season]   the open queue and recent results for that mode, plus that profile's team, cards
//                                       and lineup (in seasonal mode: this season's, with its milestones and standings)
//   GET  /api/ut/game/<game id>         one game in full (to replay it)
//   GET  /api/ut/art                    team logos and colors for drawing cards
//   GET  /api/ut/user/<profile id>      a player's name, title, records and showcase, for the hover popup on their name
//   POST /api/ut/<id>/<action>          team {name, abbr} · daily · open {pack} · lineup {lineup | 'best', which?} · sell {uids} · tradeup {uids}
//                                       queue {cancel?, tactics, balanced?, competitive?} · challenge {qid, tactics} · seen {gid} · bot {level, tactics}
//                                       season · teampack {id} · collect {id}        (tactics = { off, def, tempo }, see UT.TACTICS)
//                                       bot {level, tactics, live: true} starts a 🎮 live game · live {call} | live {sim: true} plays it
//                                       🎮 pvp {id?, act: ready | decline | toss {call} | choose {pick} | call {call, i} | pause | auto | leave}: a live game against a player (queue {live: true} starts one)
//                                       🏪 list {uid, price} · unlist {id} · buy {id}    🤝 trade {to, uid, pts?} · tradeact {id, act, uids?, pts?}
//                                       Every action takes mode: 'season' to act on this season's cards instead.
function handle(req, url, body) {
  finalizeSeasons(); tickPvp();
  const [, , , a, b] = url.split('/'); // '', 'api', 'ut', a, b
  if (req.method === 'GET') {
    if (a === 'user') return { user: userCard(b) }; // the hover popup on a player's name
    if (a === 'pvp') return { pvp: pvpOf(b, new URL(req.url, 'http://x').searchParams.get('id')), games: pvpGames(b) }; // a live game, checked every couple of seconds while it's on
    if (a === 'art') return { logos: (pools(), LOGOS), colors: COLORS }; // the cards' team logos and colors (the profile pages)
    if (a === 'game') { const g = /^[a-z0-9]{1,32}$/.test(b) && readJson(path.join(GDIR, b + '.json'), null); if (!g) throw new Error('No such game.'); return { game: g }; }
    const q = new URL(req.url, 'http://x').searchParams, mode = q.get('mode') === 'season' ? 'season' : 'main', lite = q.has('lite'), cur = seasonNow();
    const inMode = x => (mode === 'season' ? x.seasonal === cur : !x.seasonal);
    const P = pulls(), who = {};
    for (const x of P) { const w = (who[x.pid] ||= { pid: x.pid, name: x.name, n: 0, best: x.card }); w.n++; if (x.card.gr > w.best.gr) w.best = x.card; }
    // (a queued team's game plan is never sent: the challenger picks theirs blind)
    const out = { mode, seasonInfo: { n: cur, ...(cur ? { ...span(cur), name: UT.seasonPlan(cur).name, icon: UT.seasonPlan(cur).icon } : { starts: EPOCH }) },
      queue: readJson(QUEUE, []).filter(inMode).map(({ tactics, ...e }) => ({ ...e, lineup: UT.SLOTS.map(([s]) => e.cards[s] && [s, e.cards[s].n, e.cards[s].gr]).filter(Boolean) })),
      games: readJson(GAMES, []).filter(inMode).slice(0, 60),
      // the collections, logos and team list only change with a data refresh: the page's 10-second check skips them (?lite)
      ...(lite ? {} : { collections: collections().map(({ star, ...c }) => c), logos: (pools(), LOGOS), colors: COLORS }),
      boards: boards(), pulls: P.slice(0, 40), pullers: Object.values(who).sort((a, b) => b.n - a.n || b.best.gr - a.best.gr),
      ...(lite ? {} : { teams: league().teams.map(({ t, name }) => ({ t, name })).sort((a, b) => a.name.localeCompare(b.name)) }) };
    if (a) out.me = state(need(a), mode);
    if (a) { // 🏪 the market, 🤝 your trades and your news (this mode's), and (not on the quick check) who owns which card
      out.market = readJson(MARKET, []).filter(inMode);
      out.trades = readJson(TRADES, []).filter(t => (t.from.pid === a || t.to.pid === a) && (mode === 'season' ? t.seasonal === cur : !t.seasonal)).slice(0, 60);
      out.news = utOf(need(a)).news || [];
      if (!lite) {
        const own = {};
        for (const q of profiles.all()) {
          const bag = mode === 'season' ? (q.sea?.n === cur ? q.sea : null) : q.ut;
          if (q.id === a || !bag?.cards) continue;
          const h = held(bag); for (const c of bag.cards) (own[UT.baseKey(c.k)] ||= []).push({ pid: q.id, name: q.name, u: c.u, gr: c.gr, held: h.has(c.u) });
        }
        out.owners = own;
      }
    }
    return out;
  }
  if (req.method === 'POST' && a && ACTIONS[b]) {
    const p = need(a), out = { unlocked: [] }, mode = body?.mode === 'season' ? 'season' : 'main';
    const ctx = b === 'team' || b === 'pvp' ? null : ctxOf(p, mode);
    ACTIONS[b](p, body || {}, out, ctx);
    profiles.save(p);
    return { ...out, me: state(p, mode) };
  }
  throw new Error('Unknown Ultimate Team request.');
}
// 🎯 season coins from outside Ultimate Team (a right pick'em pick): into this season's section, if a season is on
function seasonCoins(p, n) { const sea = seaOf(p); if (!sea) return 0; sea.coins += n; return n; }
// the season on now, for pages outside Ultimate Team (the profiles sidebar)
const seasonInfo = () => { const n = seasonNow(); return n ? { n, ...span(n), name: UT.seasonPlan(n).name, icon: UT.seasonPlan(n).icon } : { n: 0, starts: EPOCH }; };
module.exports = { handle, finalizeSeasons, seasonCoins, seasonInfo };
