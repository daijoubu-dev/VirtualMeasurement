// 🃏 Ultimate Team, shared by the page (window.VM_UT) and the server (require): cards, rarities, packs, lineup ratings,
// game plans (tactics) and the game sim. The server opens the packs and plays the games (seeded, so a saved game replays
// exactly), the page only shows them.
// A card is one player-season from the 17-0 pool (app/perfect.js), saved on the profile as a snapshot:
//   { u: unique id, k: 'playerId|season', g: group (QB, RB, WR, TE, OL, DL, LB, DB, HC, ST), n: name, s: season, t: team, gr: grade, l: stat line, x?: extras }
// Staff cards: 🧢 HC is a head coach's season (a better coach adds a little to both units and makes your game plan's
// edges bigger and its weak spots smaller); 🏟️ ST is a stadium (more home-field edge when you host, plus its weather).
(function (root) {
  // ---------- lineup: the same eleven spots as 17-0, plus a coach and a stadium ----------
  const SLOTS = [['QB', 'QB'], ['RB', 'RB'], ['WR1', 'WR'], ['WR2', 'WR'], ['TE', 'TE'], ['OL', 'OL'],
    ['DL1', 'DL'], ['DL2', 'DL'], ['LB', 'LB'], ['DB1', 'DB'], ['DB2', 'DB'], ['HC', 'HC'], ['ST', 'ST']];
  const STAFF = ['HC', 'ST'];
  const REQUIRED = SLOTS.filter(([s]) => !STAFF.includes(s)); // the eleven players; staff spots are optional
  const GROUPS = ['QB', 'RB', 'WR', 'TE', 'OL', 'DL', 'LB', 'DB', 'HC', 'ST'];
  const NAMES = { QB: 'Quarterback', RB: 'Running back', WR: 'Wide receiver', TE: 'Tight end', OL: 'Offensive line', DL: 'Pass rusher', LB: 'Linebacker', DB: 'Defensive back', HC: 'Head coach', ST: 'Stadium' };
  // 17-0's weights: each group's spots in order of importance (the better card at a position gets the bigger share)
  const OFF_W = { QB: [0.36], OL: [0.22], WR: [0.14, 0.10], RB: [0.10], TE: [0.08] };
  const DEF_W = { DL: [0.28, 0.22], LB: [0.18], DB: [0.18, 0.14] };
  const BACKUP = 25;     // an empty player spot plays like a backup
  const NO_COACH = 40;   // no coach card: an interim coach
  const HFA = 1.5, SD = 9.5; // home field without a stadium card; one team's game-to-game swing in points

  // ---------- rarity (by grade) and packs ----------
  const RARITY = [
    { key: 'common', name: 'Common', min: 0, color: '#9aa3b0', sell: 2 },
    { key: 'rare', name: 'Rare', min: 60, color: '#3b82f6', sell: 6 },
    { key: 'epic', name: 'Epic', min: 80, color: '#a855f7', sell: 20 },
    { key: 'legendary', name: 'Legendary', min: 90, color: '#eab308', sell: 60 },
    { key: 'mythic', name: 'Mythic', min: 99, color: '#f43f5e', sell: 250 }, // the 99s: the chase
  ];
  const rarityOf = grade => [...RARITY].reverse().find(r => grade >= r.min);
  const PACKS = {
    rookie: { name: 'Rookie bundle', price: 0, cards: 10, icon: '🐣', desc: 'Free for new players: two Premium packs, 10 cards with at least two Epics.' },
    starter: { name: 'Starter pack', price: 0, cards: 13, icon: '🎁', desc: 'Free, once: one card for every spot (coach and stadium too), so you can play right away.' },
    staff: { name: 'Staff pack', price: 0, cards: 2, icon: '🧢', desc: 'Free, once: a head coach and a stadium for your team.' },
    season: { name: 'Season pack', price: 100, cards: 5, icon: '🗓️', desc: '5 cards at Standard pack odds, for season coins. The only pack in seasonal mode.' },
    standard: { name: 'Standard pack', price: 100, cards: 5, icon: '📦', odds: { common: 0.55, rare: 0.30, epic: 0.12, legendary: 0.0295, mythic: 0.0005 }, desc: '5 cards.' },
    premium: { name: 'Premium pack', price: 300, cards: 5, icon: '💎', odds: { common: 0.25, rare: 0.40, epic: 0.27, legendary: 0.0785, mythic: 0.0015 }, guarantee: 'epic', desc: '5 cards, at least one Epic or better.' },
    legend: { name: 'Legend pack', price: 1000, cards: 3, icon: '👑', odds: { common: 0, rare: 0.40, epic: 0.40, legendary: 0.197, mythic: 0.003 }, guarantee: 'legendary', desc: '3 cards, at least one Legendary.' },
  };
  const DAILY = 300;                  // free points a day (3 Standard packs)
  const REWARD = { win: 50, loss: 15 }; // points for playing a game
  // 🎁 every game against another player also hands both sides a card (a win gets better odds)
  const GAME_CARD = {
    win: { common: 0.62, rare: 0.28, epic: 0.085, legendary: 0.014, mythic: 0.001 },
    loss: { common: 0.72, rare: 0.23, epic: 0.045, legendary: 0.0045, mythic: 0.0005 },
  };
  // 🏆 collections: a legendary team's 8 cards, from its team pack (or any pack). Turn them in once (the cards are used
  // up) for points and a Mythic 99 edition of the team's star that you can't get anywhere else.
  const TEAM_PACK = { price: 500, cards: 5, icon: '🏆' }; // 1 card from the team + 4 at Standard pack odds
  const COLLECTION_PTS = 2000;

  // the 17-0 pool by group and rarity (kickers aren't in the lineup), plus the staff cards (coaches and stadiums) and the
  // Ultimate Team-only player cards ("extra": collection rosters, 2003–08 receivers)
  // player stats use today's team codes: show the team as it was that season (the 1999 Rams were STL, not LA)
  const ERA = { LA: [2016, 'STL'], LAC: [2017, 'SD'], LV: [2020, 'OAK'] };
  const teamThen = (t, s) => (ERA[t] && +s < ERA[t][0] ? ERA[t][1] : t);
  const cardOf = (P, g, row) => {
    const x = Object.fromEntries(P.cols.map((c, i) => [c, row[i]])), t = g === 'ST' ? x.team : teamThen(x.team, x.season), h = P.heads?.[x.id];
    return { k: `${x.id}|${x.season}`, g, n: g === 'OL' ? `${t} O-line` : x.name, s: x.season, t, gr: x.grade, l: x.line, ...(x.x ? { x: x.x } : {}), ...(h ? { h } : {}) };
  };
  // 📸 a card's pictures, best first: the ESPN headshot, the NFL.com one (cropped to the face), then the team logo for
  // coaches, stadiums, O-lines and players with neither (h = "espnId|nfl", see build_perfect.js; logos: today's team
  // code → logo, from the server). The page moves to the next one if a picture doesn't load.
  const TODAY = { STL: 'LA', SD: 'LAC', OAK: 'LV' };
  const teamKey = t => TODAY[t] || t;
  function photos(c, logos = {}, big = false) { // big: for the full-art Mythic cards
    const [espn, nfl] = String(c.h || '').includes('|') ? c.h.split('|') : ['', c.h || ''], out = [];
    if (espn) out.push(`https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/${espn}.png&${big ? 'w=600&h=436' : 'w=320&h=232'}&scale=crop&cquality=${big ? 85 : 75}`);
    if (nfl) out.push(`https://static.www.nfl.com/image/${nfl[0] === 'p' ? 'private' : 'upload'}/f_auto,q_auto,${big ? 'w_560,h_560' : 'w_260,h_260'},c_thumb,g_face/league/${nfl.slice(2)}`);
    const logo = logos[TODAY[c.t] || c.t]; if (logo) out.push(logo);
    return out;
  }
  function makePools(P) {
    const pools = {};
    for (const g of GROUPS) {
      pools[g] = Object.fromEntries(RARITY.map(r => [r.key, []]));
      for (const src of [P.groups, P.staff, P.extra]) for (const row of src?.[g] || []) { const c = cardOf(P, g, row); pools[g][rarityOf(c.gr).key].push(c); }
    }
    return pools;
  }
  // collections with their cards: [{ id, name, story, team, season, cards: [card], star: card, edition: card }]
  // A set never asks for a Mythic: a 99 in it (2022 Mahomes, 1999 Warner…) is needed as its Legendary set version
  // (graded SET_CAP, from the team pack); the real 99 counts too if you have it.
  const SET_CAP = 95;
  const baseKey = k => k.replace(/\|set$/, ''); // a set version and the card it's made from count as the same card
  function makeCollections(P, pools) {
    const byKey = new Map(GROUPS.flatMap(g => Object.values(pools[g]).flat().map(c => [c.k, c])));
    return (P.collections || []).map(c => {
      const cards = c.cards.map(k => byKey.get(k)).filter(Boolean).map(x => (x.gr >= 99 ? { ...x, k: `${x.k}|set`, gr: SET_CAP, set: c.name } : x)), star = byKey.get(c.star);
      if (!star || cards.length < 5) return null;
      return { ...c, cards, star, edition: { ...star, k: `${star.k}|${c.id}`, gr: 99, ed: c.name } };
    }).filter(Boolean);
  }
  // ♻️ trade-ups: 5 cards of one rarity for a random card of the next (never into Mythic)
  const TRADE_UP = { common: 'rare', rare: 'epic', epic: 'legendary' }, TRADE_N = 5;
  function tradeUpCard(pools, from, rand = Math.random) {
    const to = TRADE_UP[from]; if (!to) throw new Error("That rarity can't be traded up.");
    const g = SLOTS[Math.floor(rand() * SLOTS.length)][1], list = pools[g][nearestRar(pools, g, to)].filter(c => c.gr < 99);
    return { ...list[Math.floor(rand() * list.length)] };
  }
  // a team pack: one guaranteed card from that collection (any of its 8, repeats happen), revealed last, after the rest
  // of a Standard pack
  const openTeamPack = (col, pools, rand = Math.random) =>
    [...openPack('standard', pools, rand).slice(0, TEAM_PACK.cards - 1), { ...col.cards[Math.floor(rand() * col.cards.length)] }];
  // the nearest rarity that has a card (going up first): a group with no Mythic gives a Legendary, not a Common
  const nearestRar = (pools, g, rar) => {
    const i = RARITY.findIndex(r => r.key === rar), order = RARITY.map((r, j) => [r.key, Math.abs(j - i) + (j < i ? 0.5 : 0)]).sort((a, b) => a[1] - b[1]).map(x => x[0]);
    return order.find(r => pools[g][r].length);
  };
  // one card for playing a game
  function gameCard(pools, won, rand = Math.random) {
    const odds = GAME_CARD[won ? 'win' : 'loss'];
    let r = rand(), rar = 'common'; for (const [k, p] of Object.entries(odds)) if ((r -= p) < 0) { rar = k; break; }
    const g = SLOTS[Math.floor(rand() * SLOTS.length)][1], list = pools[g][nearestRar(pools, g, rar)];
    return { ...list[Math.floor(rand() * list.length)] };
  }
  // a pack's cards (without ids). Positions come up as often as they appear in the lineup (2 WR, 2 DL, 2 DB, 1 coach…).
  function openPack(key, pools, rand = Math.random) {
    if (key === 'rookie') return [...openPack('premium', pools, rand), ...openPack('premium', pools, rand)];
    if (key === 'season') return openPack('standard', pools, rand);
    const pack = PACKS[key]; if (!pack) throw new Error('No such pack.');
    const any = (g, rar) => { const list = pools[g][nearestRar(pools, g, rar)]; return { ...list[Math.floor(rand() * list.length)] }; }; // a random card of that group and rarity
    if (key === 'starter' || key === 'staff') { // one card per spot, mostly Commons, never the same player twice
      const out = [];
      for (const [, g] of SLOTS.filter(([s]) => key === 'starter' || STAFF.includes(s))) {
        let c; do c = any(g, rand() < 0.75 ? 'common' : 'rare'); while (out.some(x => x.k.split('|')[0] === c.k.split('|')[0]));
        out.push(c);
      }
      return out;
    }
    const roll = odds => { let r = rand(); for (const [k, p] of Object.entries(odds)) if ((r -= p) < 0) return k; return 'common'; };
    const rank = k => RARITY.findIndex(r => r.key === k);
    const rars = Array.from({ length: pack.cards }, () => roll(pack.odds));
    if (pack.guarantee && !rars.some(r => rank(r) >= rank(pack.guarantee))) {
      const better = Object.fromEntries(Object.entries(pack.odds).filter(([k]) => rank(k) >= rank(pack.guarantee)));
      const tot = Object.values(better).reduce((a, b) => a + b, 0);
      rars[rars.length - 1] = roll(Object.fromEntries(Object.entries(better).map(([k, p]) => [k, p / tot])));
    }
    // the best card comes out last (the reveal saves it)
    return rars.sort((a, b) => rank(a) - rank(b)).map(r => any(SLOTS[Math.floor(rand() * SLOTS.length)][1], r));
  }

  // ---------- ratings: grades → offense / defense (like 17-0) → points scored and allowed per game ----------
  function unitGrade(cards, W) {
    let tot = 0;
    for (const [g, ws] of Object.entries(W)) {
      const gr = SLOTS.filter(([, grp]) => grp === g).map(([s]) => cards[s]?.gr ?? BACKUP).sort((a, b) => b - a);
      ws.forEach((w, i) => (tot += w * gr[i]));
    }
    return tot;
  }
  // the coach adds up to ±1.5 points a game on each side of the ball; the stadium sets home field (1.5 to 3.5 points)
  const coachOf = cards => cards.HC?.gr ?? NO_COACH;
  const hfaOf = cards => (cards.ST ? 1.5 + 2 * cards.ST.gr / 99 : HFA);
  function ratings(cards) {
    const o = unitGrade(cards, OFF_W), d = unitGrade(cards, DEF_W), c = coachOf(cards);
    return { o, d, c, hfa: hfaOf(cards), ovr: Math.round((o + d) / 2), ppg: 22 + (o - 50) * 0.42 + (c - 50) * 0.03, pa: Math.max(7, 22 - (d - 50) * 0.38 - (c - 50) * 0.03) };
  }
  const erf = x => { const t = 1 / (1 + 0.3275911 * Math.abs(x)), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x >= 0 ? y : -y; };

  // ---------- 📋 game plans: an offense, a defense and a tempo, picked before the game ----------
  const TACTICS = {
    off: {
      balanced: { name: 'Balanced', icon: '⚖️', desc: 'No edge, no weak spot.' },
      run: { name: 'Ground & pound', icon: '🐂', desc: 'Run it down their throat. Needs a good back and line. Beats zone and the blitz, dies against a stacked box.' },
      pass: { name: 'Air raid', icon: '✈️', desc: 'Throw early and often. Needs a QB and receivers. Shreds a stacked box, the blitz gets home.' },
      quick: { name: 'Quick game', icon: '⏱️', desc: 'Short, fast throws: the blitz never gets there. Stalls against zone and press man.' },
      deep: { name: 'Shot plays', icon: '🏹', desc: 'Go deep. Boom or bust: kills a stacked box and press man, Cover 2 is built to stop it, and the blitz arrives first.' },
    },
    def: {
      balanced: { name: 'Base defense', icon: '🛡️', desc: 'No edge, no weak spot.' },
      blitz: { name: 'Blitz', icon: '⚡', desc: 'Send pressure. Needs pass rushers. Wrecks deep shots and the air raid, quick throws and the run beat it.' },
      box: { name: 'Stack the box', icon: '🧱', desc: 'Eight in the box. Stuffs the run, leaves the deep part of the field open.' },
      zone: { name: 'Cover 2 zone', icon: '🕸️', desc: 'Keep everything in front. Stops shot plays and short passing, soft against the run.' },
      man: { name: 'Press man', icon: '🔒', desc: 'Jam the receivers. Needs good DBs. Smothers quick throws, a deep shot can beat it.' },
    },
    tempo: {
      normal: { name: 'Normal', icon: '🏈', desc: 'A regular game.' },
      hurry: { name: 'Hurry-up', icon: '💨', desc: 'More plays and more points for both teams, wilder swings. Pairs with quick and air-raid passing.' },
      grind: { name: 'Clock killer', icon: '🐢', desc: 'Long drives: fewer points and smaller swings. Pairs with ground & pound.' },
    },
  };
  const DEFAULT_PLAN = { off: 'balanced', def: 'balanced', tempo: 'normal' };
  const planOf = t => ({ off: TACTICS.off[t?.off] ? t.off : 'balanced', def: TACTICS.def[t?.def] ? t.def : 'balanced', tempo: TACTICS.tempo[t?.tempo] ? t.tempo : 'normal' });
  // points for the offense, by its plan against the other team's defense (a balanced side has no edge and no weakness)
  const VS = {
    run: { blitz: 2.5, box: -5, zone: 4, man: 1.5 },
    pass: { blitz: -2.5, box: 4, zone: -2, man: 1 },
    quick: { blitz: 4.5, box: 1, zone: -2.5, man: -4 },
    deep: { blitz: -4, box: 4.5, zone: -5, man: 3 },
  };
  const avgGr = (C, ...slots) => slots.reduce((a, s) => a + (C[s]?.gr ?? BACKUP), 0) / slots.length;
  // 🎨 a card's playstyle: how much better or worse (in grade points) it plays in each plan. It's what the season was best
  // at compared with cards of the same grade at the position, always paid for somewhere else: a card's styles add up to zero, so even
  // a Mythic is great at a thing or two and has a drawback. The stronger the lean, the bigger the swing (STYLE_MIN to _MAX).
  const STYLE_MIN = 10, STYLE_MAX = 28, MYTHIC_MIN = 20, styles = new Map();
  // each stat's usual value for a card's grade (a + b × grade) and its spread: a style is against cards of the same grade, so
  // Mythics differ from each other too (fitted on cards graded 55+)
  const NORM = {
    QB: { yds: [2048, 21.95, 767.4], tdr: [2.743, 0.05163, 1.21], intr: [5.514, -0.03247, 1.023] },
    RB: { rush: [97.86, 13.34, 268.9], td: [-9.052, 0.2528, 3.622], rec: [-140.5, 6.267, 184.5] },
    WR: { rec: [11.34, 0.8428, 17.81], yds: [-101.1, 15.02, 200], ypc: [11.45, 0.03457, 2.108], td: [-4.856, 0.1564, 2.47] },
    OL: { ypc: [3.305, 0.0148, 0.399], sk: [8.087, -0.034, 1.582] },
    DL: { sk: [-14.66, 0.2826, 2.392], tfl: [-12.89, 0.2821, 4.18] },
    LB: { tkl: [80.23, 0.2687, 27.81], sk: [-5.424, 0.1068, 3.233], int: [-1.438, 0.03555, 1.376] },
    DB: { int: [-5.642, 0.114, 1.733], pd: [-5.245, 0.213, 4.51], tkl: [57.61, 0.05589, 17.52] },
    TE: { rec: [-0.6122, 0.7909, 18.09], yds: [-259.6, 12.42, 192.8], ypc: [8.236, 0.04537, 1.609], td: [-5.097, 0.1365, 2.542] },
  };
  const statOf = (c, re) => { const m = String(c.l).match(re); return m ? +m[1].replace(/,/g, '') : NaN; };
  const rushOf = c => statOf(c, /([\d,]+) rush(?:\b|$)/); // a QB's line lists 300+ rushing yards
  function styleOf(c) {
    if (!c?.l || !NORM[c.g]) return {};
    const key = c.k + c.l; if (styles.has(key)) return styles.get(key);
    if (c.sty) return c.sty; // (a Legend whose line doesn't show it)
    const n = re => statOf(c, re), z = (k, v) => (Number.isFinite(v) ? Math.max(-8, Math.min(8, (v - NORM[c.g][k][0] - NORM[c.g][k][1] * Math.min(c.gr, 99)) / NORM[c.g][k][2])) : 0); // (a stat the line doesn't have counts as average)
    let raw = {};
    if (c.g === 'QB') {
      const y = n(/^([\d,]+) (?:pass )?yds/), td = z('tdr', n(/([\d,]+) TD/) / y * 1000), int = z('intr', n(/([\d,]+) INT/) / y * 1000), rush = rushOf(c);
      raw = { pass: z('yds', y), deep: td + 0.25 * int, quick: -int, ...(rush ? { run: (rush - 250) / 250 } : {}) }; // (a pocket QB's legs aren't a style: his drawback is in the passing game)
    } else if (c.g === 'WR') raw = { deep: 1.2 * z('ypc', n(/rec, ([\d,]+) yds/) / n(/^([\d,]+) rec/)) + 0.6 * z('td', n(/([\d,]+) TD/)), quick: z('rec', n(/^([\d,]+) rec/)) - 0.5 * z('ypc', n(/rec, ([\d,]+) yds/) / n(/^([\d,]+) rec/)), pass: 0.8 * z('yds', n(/rec, ([\d,]+) yds/)) };
    else if (c.g === 'TE') raw = { deep: z('ypc', n(/rec, ([\d,]+) yds/) / n(/^([\d,]+) rec/)), quick: z('rec', n(/^([\d,]+) rec/)), run: 0.6 * z('td', n(/([\d,]+) TD/)) - 0.8 * z('rec', n(/^([\d,]+) rec/)) };
    else if (c.g === 'RB') raw = { run: 0.7 * z('rush', n(/^([\d,]+) rush/)) + 0.3 * z('td', n(/([\d,]+) TD/)), quick: z('rec', n(/([\d,]+) rec yds/)) };
    else if (c.g === 'OL') raw = { run: z('ypc', n(/([\d.]+) yds\/carry/)), pass: -z('sk', n(/([\d.]+)% sack/)) };
    else if (c.g === 'DL') { const tfl = n(/([\d,]+) TFL/); raw = { blitz: z('sk', n(/([\d.]+) sacks/)), box: tfl ? z('tfl', tfl) : 0 }; } // (older seasons have no TFLs: 0 isn't a real 0)
    else if (c.g === 'LB') raw = { blitz: z('sk', n(/([\d.]+) sacks/)), box: z('tkl', n(/^([\d,]+) tkl/)), zone: z('int', n(/([\d,]+) INT/)) };
    else if (c.g === 'DB') raw = { zone: z('int', n(/^([\d,]+) INT/)), man: z('pd', n(/([\d,]+) PD/)) };
    const v = Object.values(raw), avg = v.reduce((a, b) => a + b, 0) / v.length, top = Math.max(...v.map(x => Math.abs(x - avg)));
    const size = Math.max(c.gr >= 99 ? MYTHIC_MIN : STYLE_MIN, Math.min(STYLE_MAX, 6 + 11 * top));
    const st = top < 0.02 ? {} : Object.fromEntries(Object.entries(raw).map(([k, x]) => [k, Math.round((x - avg) / top * size)]));
    styles.set(key, st);
    return st;
  }
  // a card's best and worst plan
  const sortedStyle = c => Object.entries(styleOf(c)).sort((a, b) => b[1] - a[1]);
  const mainStyle = c => { const e = sortedStyle(c)[0]; return e && e[1] >= 4 ? e[0] : null; };
  const weakStyle = c => { const e = sortedStyle(c).pop(); return e && e[1] <= -4 ? e[0] : null; };
  // how much each spot counts in a plan
  const OFF_FIT = { run: { RB: 0.4, OL: 0.35, TE: 0.15, QB: 0.1 }, pass: { QB: 0.4, WR1: 0.2, WR2: 0.2, OL: 0.2 }, quick: { QB: 0.3, RB: 0.25, TE: 0.25, WR2: 0.2 }, deep: { WR1: 0.4, QB: 0.35, WR2: 0.15, TE: 0.1 } };
  const DEF_FIT = { blitz: { DL1: 0.35, DL2: 0.35, LB: 0.3 }, box: { DL1: 0.33, DL2: 0.33, LB: 0.34 }, zone: { DB1: 0.35, DB2: 0.35, LB: 0.3 }, man: { DB1: 0.5, DB2: 0.5 } };
  // a lineup in a plan: the average grade and the average style of its spots; as points a game, styles count far more
  const fitOf = (C, plan, W) => Object.entries(W).reduce((a, [s, w]) => ({ g: a.g + w * (C[s]?.gr ?? BACKUP), st: a.st + w * (C[s] ? styleOf(C[s])[plan] || 0 : 0) }), { g: 0, st: 0 });
  const planGr = (C, plan, W) => { const f = fitOf(C, plan, W); return f.g + f.st; };
  const FIT_G = 0.05, FIT_ST = 0.25;
  const planFit = (C, plan) => { const W = OFF_FIT[plan] || DEF_FIT[plan]; if (!W) return 0; const f = fitOf(C, plan, W); return (f.g - 65) * FIT_G + f.st * FIT_ST; };

  // ✨ perks: every Mythic (and 👑 Legend) has one, by position. In 🎮 live games a perk changes the odds of the calls and
  // moments it's about (odds), how often a good call breaks big (boom) or a bad one blows up (risk). In simmed games it's
  // worth a little all the time and more when the game plan is the one it's about. x = { kind, o, d, home } of a call.
  const PASSES = ['pass', 'fade', 'quick', 'screen', 'deep', 'pa'], RUNS = ['run', 'keeper'];
  const PERKS = {
    ice: { g: 'QB', icon: '🧊', name: 'Ice in his veins', desc: 'Two-minute drills: +18% on every call.', on: x => x.kind === 'drive', odds: 0.18, plans: ['pass', 'quick'] },
    scrambler: { g: 'QB', icon: '🏃', name: 'Scrambler', desc: 'QB keepers: +20%, and they break big more often.', on: x => x.o === 'keeper', odds: 0.2, boom: 0.2, plans: ['run'] },
    cannon: { g: 'QB', icon: '🚀', name: 'Cannon arm', desc: 'Go routes and play-action: +15%.', on: x => x.o === 'deep' || x.o === 'pa', odds: 0.15, plans: ['deep'] },
    surgeon: { g: 'QB', icon: '🩺', name: 'Surgeon', desc: 'Dropbacks and quick slants: +13%, and bad ones blow up less.', on: x => x.o === 'pass' || x.o === 'quick', odds: 0.13, risk: -0.2, plans: ['pass', 'quick'] },
    ram: { g: 'RB', icon: '🐏', name: 'Battering ram', desc: 'Runs in the red zone and on 4th down: +20%.', on: x => RUNS.includes(x.o) && (x.kind === 'redzone' || x.kind === 'fourth'), odds: 0.2, plans: ['run'] },
    homerun: { g: 'RB', icon: '💥', name: 'Home-run hitter', desc: 'Power runs and screens: +5%, and they break big far more often.', on: x => x.o === 'run' || x.o === 'screen', odds: 0.05, boom: 0.35, plans: ['run'] },
    swiss: { g: 'RB', icon: '🪄', name: 'Safety valve', desc: 'Screens and quick slants: +15%.', on: x => x.o === 'screen' || x.o === 'quick', odds: 0.15, plans: ['quick'] },
    mossed: { g: 'WR', icon: '🙌', name: 'Mossed!', desc: 'Fades anywhere, and any deep shot in the red zone: +18%.', on: x => x.o === 'fade' || (x.o === 'deep' && x.kind === 'redzone'), odds: 0.18, plans: ['pass', 'deep'] },
    burner: { g: 'WR', icon: '💨', name: 'Burner', desc: 'Go routes and play-action: +8%, and they break big far more often.', on: x => x.o === 'deep' || x.o === 'pa', odds: 0.08, boom: 0.3, plans: ['deep'] },
    route: { g: 'WR', icon: '📐', name: 'Route technician', desc: 'Dropbacks and quick slants against man coverage: +20%.', on: x => (x.o === 'pass' || x.o === 'quick') && (x.d === 'man' || x.d === 'robber'), odds: 0.2, plans: ['quick', 'pass'] },
    redzone: { g: 'TE', icon: '🗼', name: 'Red-zone tower', desc: 'Passes in the red zone: +17%.', on: x => x.kind === 'redzone' && PASSES.includes(x.o), odds: 0.17, plans: ['pass', 'deep'] },
    chains: { g: 'TE', icon: '⛓️', name: 'Moves the chains', desc: 'Passes on 3rd and 4th down: +15%.', on: x => (x.kind === 'third' || x.kind === 'fourth' || x.kind === 'backed') && PASSES.includes(x.o), odds: 0.15, plans: ['quick'] },
    wall: { g: 'OL', icon: '🧱', name: 'The wall', desc: 'Passes against blitzes: +18%.', on: x => PASSES.includes(x.o) && (x.d === 'blitz' || x.d === 'fire'), odds: 0.18, plans: ['pass', 'deep'] },
    maulers: { g: 'OL', icon: '🚜', name: 'Maulers', desc: 'Power runs: +14%.', on: x => x.o === 'run', odds: 0.14, plans: ['run'] },
    closer: { g: 'DL', icon: '⏰', name: 'Clutch sacker', desc: 'Their two-minute drills: −15%, and they blow up more.', on: x => x.kind === 'drive', odds: 0.15, risk: 0.2, plans: ['blitz'] },
    wrecker: { g: 'DL', icon: '🌪️', name: 'Run wrecker', desc: 'Their runs: −14%.', on: x => RUNS.includes(x.o), odds: 0.14, plans: ['box'] },
    hammer: { g: 'LB', icon: '🔨', name: 'The hammer', desc: 'Your blitzes: −10% for them, and they blow up more.', on: x => x.d === 'blitz' || x.d === 'fire', odds: 0.1, risk: 0.2, plans: ['blitz'] },
    enforcer: { g: 'LB', icon: '🛑', name: 'Goal-line enforcer', desc: 'Their red-zone and 4th-down plays: −12%.', on: x => x.kind === 'redzone' || x.kind === 'fourth', odds: 0.12, plans: ['box'] },
    shadow: { g: 'LB', icon: '👁️', name: 'Shadow', desc: 'Their keepers, screens and quick slants: −13%.', on: x => ['keeper', 'screen', 'quick'].includes(x.o), odds: 0.13, plans: ['zone'] },
    hawk: { g: 'DB', icon: '🦅', name: 'Ball hawk', desc: 'Their passes: −5%, and bad ones turn into takeaways far more often.', on: x => PASSES.includes(x.o), odds: 0.05, risk: 0.3, plans: ['zone'] },
    island: { g: 'DB', icon: '🏝️', name: 'Island', desc: 'Your press man and robber: −14% for them.', on: x => x.d === 'man' || x.d === 'robber', odds: 0.14, plans: ['man'] },
    clockm: { g: 'HC', icon: '⏱️', name: 'Clock master', desc: 'Two-minute drills, yours and theirs: 9% your way.', on: x => x.kind === 'drive', odds: 0.09, both: true },
    gambler: { g: 'HC', icon: '🎲', name: 'Riverboat gambler', desc: '4th downs and sudden changes with the ball: +12%.', on: x => x.kind === 'fourth' || x.kind === 'sudden', odds: 0.12 },
    noise: { g: 'ST', icon: '📣', name: 'Deafening', desc: "At home: −8% on the other team's 3rd downs, 4th downs and two-minute drills.", on: x => ['third', 'fourth', 'backed', 'drive'].includes(x.kind), odds: 0.08 },
  };
  // who has which: the famous ones by name, everyone else by what the card is best at
  const PERK_BY_NAME = {
    'Tom Brady': 'ice', 'Joe Montana': 'ice', 'Patrick Mahomes': 'ice', 'Lamar Jackson': 'scrambler', 'Steve Young': 'scrambler', 'Dan Marino': 'cannon', 'Kurt Warner': 'cannon', 'Peyton Manning': 'surgeon',
    'Emmitt Smith': 'ram', 'Walter Payton': 'ram', 'Jim Brown': 'ram', 'Priest Holmes': 'ram', 'LaDainian Tomlinson': 'ram', 'Barry Sanders': 'homerun', 'Chris Johnson': 'homerun', 'Marshall Faulk': 'swiss', 'Christian McCaffrey': 'swiss',
    'Randy Moss': 'mossed', 'Odell Beckham Jr.': 'mossed', 'Terrell Owens': 'mossed', 'Torry Holt': 'burner', 'Jerry Rice': 'route', 'Marvin Harrison': 'route', 'Cooper Kupp': 'route', 'Davante Adams': 'route', 'Antonio Brown': 'route', 'Puka Nacua': 'route',
    'Rob Gronkowski': 'redzone', 'Antonio Gates': 'redzone', 'Travis Kelce': 'chains', 'Kellen Winslow': 'chains',
    'J.J. Watt': 'closer', 'Von Miller': 'closer', 'Michael Strahan': 'closer', 'Dwight Freeney': 'closer', 'Aaron Donald': 'wrecker', 'Reggie White': 'closer',
    'Lawrence Taylor': 'hammer', 'Micah Parsons': 'hammer', 'Shaquil Barrett': 'hammer', 'Ray Lewis': 'enforcer', 'Patrick Willis': 'enforcer', 'Brian Urlacher': 'shadow', 'Derrick Brooks': 'shadow',
    'Ed Reed': 'hawk', 'Charles Woodson': 'hawk', 'Ronnie Lott': 'hawk', 'Deion Sanders': 'island', 'Champ Bailey': 'island', 'Richard Sherman': 'island',
    'Bill Belichick': 'clockm', 'Vince Lombardi': 'clockm', 'Don Shula': 'clockm', 'Jon Gruden': 'gambler', 'Dick Vermeil': 'gambler', 'Bill Walsh': 'gambler',
  };
  function perkOf(c) {
    if (!c || !(c.gr >= 99 || c.legend)) return null;
    const named = PERK_BY_NAME[c.n]; if (named && PERKS[named].g === c.g) return { key: named, ...PERKS[named] };
    const m = sortedStyle(c)[0]?.[0];
    const key = { QB: rushOf(c) >= 450 ? 'scrambler' : m === 'deep' ? 'cannon' : 'surgeon', RB: m === 'quick' ? 'swiss' : 'homerun', WR: m === 'deep' ? 'burner' : m === 'pass' ? 'mossed' : 'route', TE: m === 'quick' ? 'chains' : 'redzone',
      OL: m === 'run' ? 'maulers' : 'wall', DL: m === 'box' ? 'wrecker' : 'closer', LB: m === 'blitz' ? 'hammer' : m === 'zone' ? 'shadow' : 'enforcer', DB: m === 'man' ? 'island' : 'hawk', HC: 'gambler', ST: 'noise' }[c.g];
    return key ? { key, ...PERKS[key] } : null;
  }
  const isOffPerk = k => ['QB', 'RB', 'WR', 'TE', 'OL'].includes(PERKS[k].g);
  // a lineup's perks in a simmed game, in points for that side of the ball
  const PERK_SIM = 0.25, PERK_PLAN = 1;
  const perkPts = (C, off, plan) => Object.values(C).map(perkOf).filter(p => p && p.plans && isOffPerk(p.key) === off).reduce((a, p) => a + (p.plans.includes(plan) ? PERK_PLAN : PERK_SIM), 0);
  const coachMult = c => 0.75 + c / 200; // a 99 coach makes his side's edges ~25% bigger, a 1 coach ~25% smaller
  // Everything the plans do to one team's scoring: points, extra swing, and the reasons (for the game page)
  function planEdge(atkCards, atkPlan, defCards, defPlan) {
    const notes = [], o = atkPlan.off, d = defPlan.def;
    const vs = VS[o]?.[d] || 0;
    const fitO = planFit(atkCards, o), fitD = planFit(defCards, d);
    const raw = vs + fitO - fitD, mult = raw > 0 ? coachMult(coachOf(atkCards)) : coachMult(coachOf(defCards));
    let pts = raw * mult, sd = 0;
    if (vs) notes.push({ kind: vs > 0 ? 'beat' : 'stuffed', pts: vs * mult, o, d });
    if (Math.abs(fitO) >= 0.3) notes.push({ kind: 'fitO', pts: fitO * mult, o });
    if (Math.abs(fitD) >= 0.3) notes.push({ kind: 'fitD', pts: -fitD * mult, d });
    // ✨ perks: both sides' (they count whatever the plans are, more in the plan they're about)
    const pk = perkPts(atkCards, true, o) - perkPts(defCards, false, d);
    if (pk) { pts += pk; if (Math.abs(pk) >= 0.5) notes.push({ kind: 'perk', pts: pk }); }
    // tempo (both teams' choices count for both teams' scoring) and the plans that pair with it
    for (const t of [atkPlan.tempo, defPlan.tempo]) { if (t === 'hurry') { pts += 1; sd += 1.2; } if (t === 'grind') { pts -= 1.2; sd -= 1.2; } }
    if ((atkPlan.tempo === 'hurry' && (o === 'quick' || o === 'pass')) || (atkPlan.tempo === 'grind' && o === 'run')) { pts += 0.8; notes.push({ kind: 'tempo', pts: 0.8, o, t: atkPlan.tempo }); }
    if (o === 'deep') sd += 1.5;      // boom or bust
    if (d === 'blitz') sd += 1;       // big plays both ways
    return { pts, sd, notes };
  }
  function expected(home, away, homePlan, awayPlan) {
    const H = ratings(home), A = ratings(away), hp = planOf(homePlan), ap = planOf(awayPlan);
    const eH = planEdge(home, hp, away, ap), eA = planEdge(away, ap, home, hp);
    const eh = H.ppg + (A.pa - 22) / 2 + H.hfa / 2 + eH.pts, ea = A.ppg + (H.pa - 22) / 2 - H.hfa / 2 + eA.pts;
    const sdH = Math.max(6, SD + eH.sd), sdA = Math.max(6, SD + eA.sd);
    return { eh, ea, sdH, sdA, edges: { home: eH, away: eA }, homeWin: 0.5 * (1 + erf((eh - ea) / Math.hypot(sdH, sdA) / Math.SQRT2)) };
  }

  // ---------- the game: score, scoring plays (like the Super Bowl sim) and a box score that adds up ----------
  // seeded random numbers, so the same seed always replays the same game
  const rng = seed => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const clock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const TWO_PT = [-2, -5, -10, 1, 5]; // score margin right after a TD (before the try) where teams go for 2
  // how each plan moves the stat lines (offense's own plan, then the defense it faces)
  const BOX_O = { // carries, attempts, completion %, yards per catch, sack rate ×, INT rate +, TD run share +, long-TD chance
    balanced: { car: 0, att: 0, cmp: 0, ypc: 0, sk: 1, int: 0, run: 0, long: 0.2 },
    run: { car: 7, att: -7, cmp: 0.02, ypc: -0.4, sk: 0.9, int: -0.1, run: 0.15, long: 0.15 },
    pass: { car: -5, att: 7, cmp: 0, ypc: 0.5, sk: 1.1, int: 0.15, run: -0.12, long: 0.22 },
    quick: { car: -2, att: 3, cmp: 0.05, ypc: -1.8, sk: 0.6, int: -0.05, run: -0.05, long: 0.1 },
    deep: { car: -3, att: 1, cmp: -0.07, ypc: 3.2, sk: 1.25, int: 0.3, run: -0.1, long: 0.4 },
  };
  const BOX_D = { // what the defense's plan does to the offense facing it (yards per carry +, completion %, yards per catch, sacks ×, INT +, run share +)
    balanced: { ypc: 0, cmp: 0, ycp: 0, sk: 1, int: 0, run: 0 },
    blitz: { ypc: 0.2, cmp: -0.01, ycp: 0.8, sk: 1.6, int: 0.2, run: 0 },
    box: { ypc: -0.7, cmp: 0.01, ycp: 0.4, sk: 1.1, int: 0, run: -0.08 },
    zone: { ypc: 0.4, cmp: 0.03, ycp: -1.5, sk: 0.85, int: 0.1, run: 0.06 },
    man: { ypc: 0.1, cmp: -0.04, ycp: 0.5, sk: 1, int: 0.15, run: 0 },
  };

  // side = { name, abbr, cards: { slot: card }, tactics? }; the home side is the one who queued the game (and its stadium)
  // opts.live = { scale, extras }: a 🎮 live game. The sim plays a "background" game at scale × the usual scoring (no missed
  // extra points or 2-point tries, no overtime yet), then the plays decided at the key moments (extras: { team, pts, kind,
  // who: [slots, 'K' for the kicker], yds, q, t, text }) are merged in at their times. Everything random about the
  // background comes first, so the same seed gives the same background whatever was decided.
  function simGame(homeSide, awaySide, seed, opts = {}) {
    const LV = opts.live || null;
    const R0 = rng(seed);
    const rand = () => R0();
    const randn = () => { let u = 0, v = 0; while (!u) u = rand(); while (!v) v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const rnd = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
    const poisson = l => { let k = 0, p = 1; const L = Math.exp(-l); do { k++; p *= rand(); } while (p > L); return k - 1; };
    const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
    const pick = list => { const tot = list.reduce((a, x) => a + x.w, 0); let r = rand() * tot; for (const x of list) if ((r -= x.w) <= 0) return x.p; return list[0]?.p; };
    const shuffle = arr => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };
    const fact = n => (n < 2 ? 1 : n * fact(n - 1)), pois = (k, l) => Math.exp(-l) * l ** k / fact(k);
    const sum = a => a.reduce((x, y) => x + y, 0);
    // split n among items by weight, one at a time
    const handOut = (n, items) => { const m = new Map(); for (let i = 0; i < n && items.length; i++) { const p = pick(items); m.set(p, (m.get(p) || 0) + 1); } return m; };
    const S = { home: homeSide, away: awaySide };
    const plan = { home: planOf(homeSide.tactics), away: planOf(awaySide.tactics) };

    // 🌦️ weather at the host's stadium (no stadium card: a mild day)
    const st = homeSide.cards.ST, roof = st?.x?.roof || 'outdoors';
    let wx;
    if (roof !== 'outdoors') wx = { kind: 'dome', temp: 72, text: `${roof === 'dome' ? 'Dome' : 'Roof closed'}, 72°`, pts: 0.5, pass: 1.03, run: 0 };
    else {
      const temp = Math.round((st?.x?.dec ?? 55) + randn() * 8);
      const snow = temp <= 34 && rand() < 0.35, rain = !snow && temp > 34 && rand() < 0.18, wind = !snow && rand() < 0.12;
      wx = snow ? { kind: 'snow', temp, text: `Snow, ${temp}° ❄️`, pts: -2, pass: 0.85, run: 0.1 }
        : temp <= 25 ? { kind: 'cold', temp, text: `Frozen, ${temp}° 🥶`, pts: -1, pass: 0.92, run: 0.06 }
        : rain ? { kind: 'rain', temp, text: `Rain, ${temp}° 🌧️`, pts: -1, pass: 0.92, run: 0.06 }
        : wind ? { kind: 'wind', temp, text: `Windy, ${temp}° 🌬️`, pts: -1, pass: 0.9, run: 0.05 }
        : { kind: 'clear', temp, text: `Clear, ${temp}°`, pts: 0, pass: 1, run: 0 };
    }

    // who's who: each card becomes a player in the sim (O-line and empty spots have no name in the stats)
    const R = {};
    for (const side of ['home', 'away']) {
      const C = S[side].cards, abbr = S[side].abbr, O = BOX_O[plan[side].off], D = BOX_D[plan[side === 'home' ? 'away' : 'home'].def];
      const pl = slot => { const c = C[slot]; return { name: c ? c.n : `${abbr} backup`, slot, gr: c?.gr ?? BACKUP, l: c?.l || '' }; };
      const P = Object.fromEntries(REQUIRED.map(([s]) => [s, pl(s)]));
      const num = (re, s) => { const m = s.match(re); return m ? +m[1].replace(/,/g, '') : 0; };
      const qbRush = num(/([\d,]+) rush$/, P.QB.l); // the 17-0 line notes 300+ rushing yards for a running QB
      const ypr = (p, d) => { const r = num(/^([\d,]+) rec/, p.l), y = num(/rec, ([\d,]+) yds/, p.l); return r >= 20 && y ? y / r : d; };
      const f = p => 0.5 + p.gr / 100;
      R[side] = {
        P, qbRush, qb: P.QB, kicker: { name: `${abbr} kicker` }, O, D,
        rushers: [{ p: P.RB, w: 0.84 }, { p: P.QB, w: 0.06 + Math.min(0.3, qbRush / 4000) }],
        receivers: [{ p: P.WR1, w: 0.31 * f(P.WR1) }, { p: P.WR2, w: 0.25 * f(P.WR2) }, { p: P.TE, w: 0.24 * f(P.TE) * (plan[side].off === 'quick' ? 1.3 : 1) }, { p: P.RB, w: 0.2 * f(P.RB) }],
        ypr: new Map([[P.WR1, ypr(P.WR1, 13)], [P.WR2, ypr(P.WR2, 12.5)], [P.TE, ypr(P.TE, 11)], [P.RB, 7.8]]),
        hawks: [{ p: P.DB1, w: 0.38 * f(P.DB1) }, { p: P.DB2, w: 0.34 * f(P.DB2) }, { p: P.LB, w: 0.28 * f(P.LB) }],
        strippers: [{ p: P.DL1, w: 0.4 * f(P.DL1) }, { p: P.DL2, w: 0.35 * f(P.DL2) }, { p: P.LB, w: 0.25 * f(P.LB) }],
        returners: [{ p: P.WR2, w: 1 }, { p: P.DB2, w: 1, punt: true }],
        rushShare: clamp(0.4 + (P.RB.gr - P.QB.gr) * 0.002 + qbRush / 10000 + O.run + D.run + wx.run, 0.18, 0.7),
      };
    }

    // the final score
    const E = expected(homeSide.cards, awaySide.cards, plan.home, plan.away);
    let realScore = x => { x = Math.max(0, Math.round(x)); return x === 1 ? (rand() < 0.5 ? 0 : 3) : x; };
    const k = LV ? LV.scale : 1;
    const liveScore = x => { x = Math.max(0, Math.round(x)); const odd = { 1: 0, 2: 3, 4: 3, 5: 6, 8: 7, 11: 10 }; return x in odd ? odd[x] : x; }; // (TDs and field goals add up to these)
    if (LV) realScore = liveScore;
    let hs = realScore((E.eh + wx.pts) * k + randn() * E.sdH * Math.sqrt(k)), as = realScore((E.ea + wx.pts) * k + randn() * E.sdA * Math.sqrt(k));
    let ot = !LV && hs === as;
    if (ot) rand() < 1 / (1 + Math.exp(-(E.eh - E.ea) / 7)) ? (hs += 3) : (as += 3); // overtime field goal
    const g = { home: 'home', away: 'away', hs, as, ot, winner: hs > as ? 'home' : 'away' };
    g.loser = g.winner === 'home' ? 'away' : 'home'; g.ws = Math.max(hs, as); g.ls = Math.min(hs, as);

    // Break a team's points into touchdowns (with extra point, failed try or 2-point conversion), field goals and the
    // odd safety, credited to its cards. About 1 TD in 15 is scored by the defense or a return man. Every TD keeps its
    // yards, and the box score is built on top of them.
    function scoringPlays(team, pts) {
      const Rm = R[team], O = R[team === 'home' ? 'away' : 'home'], ways = [];
      for (let t = 0; 6 * t <= pts; t++) for (let m = 0; m <= Math.min(t, 2); m++) for (let two = 0; two + m <= Math.min(t, 3); two++) for (let sf = 0; sf <= 2; sf++) {
        if (LV && (m || two)) continue; // (a live game's background: plain extra points)
        const r = pts - (7 * t - m + two) - 2 * sf;
        if (r >= 0 && r % 3 === 0) ways.push({ p: { t, m, two, sf, f: r / 3 }, w: pois(t, 2.6) * pois(r / 3, 1.7) * 0.025 ** m * 0.012 ** two * 0.008 ** sf });
      }
      const { t, m, two, sf, f } = pick(ways) || { t: 0, m: 0, two: 0, sf: 0, f: 0 };
      const plays = [], longRun = clamp(0.12 + (Rm.D.ypc || 0) * 0.08, 0.04, 0.2), longPass = clamp(Rm.O.long + (Rm.D.ycp || 0) * 0.04, 0.05, 0.5);
      for (let i = 0; i < t; i++) {
        const pp = i < m ? 6 : i < m + two ? 8 : 7, r = rand();
        let p, yds;
        if (r < 0.035 && (p = pick(Rm.hawks))) plays.push({ team, pts: pp, kind: 'def', pick6: true, text: `${O.qb.name} picked off by ${p.name}, ${rnd(15, 75)}-yd pick-six 🦅`, who: [p] });
        else if (r < 0.055 && (p = pick(Rm.strippers))) plays.push({ team, pts: pp, kind: 'def', fumble: true, text: `${p.name} ${rnd(5, 60)}-yd fumble return TD`, who: [p] });
        else if (r < 0.075) { const x = Rm.returners[Math.floor(rand() * 2)]; plays.push({ team, pts: pp, kind: 'ret', text: `${x.p.name} ${x.punt ? rnd(45, 85) + '-yd punt' : rnd(90, 105) + '-yd kickoff'} return TD ⚡`, who: [x.p], kick: !x.punt }); }
        else if (rand() < Rm.rushShare) { p = pick(Rm.rushers); yds = p === Rm.qb ? rnd(1, 25) : rnd(1, 15) + (rand() < longRun ? rnd(10, 60) : 0); plays.push({ team, pts: pp, kind: 'run', yds, text: `${p.name} ${yds}-yd TD run`, who: [p] }); }
        else { p = pick(Rm.receivers); yds = rnd(3, 25) + (rand() < longPass ? rnd(10, 50) : 0); plays.push({ team, pts: pp, kind: 'pass', yds, text: `${Rm.qb.name} ${yds}-yd TD pass to ${p.name}`, who: [Rm.qb, p] }); }
      }
      for (let i = 0; i < f; i++) plays.push({ team, pts: 3, kind: 'fg', yds: rnd(22, wx.kind === 'snow' || wx.kind === 'wind' ? 46 : 54), who: [Rm.kicker] });
      for (let i = 0; i < sf; i++) plays.push({ team, pts: 2, kind: 'sf', text: `${S[team].name} defense: safety`, who: [] });
      return plays;
    }
    // How un-football-like an order of scoring plays is (0 = reads like a real game)
    function flowPenalty(order) {
      let h = 0, a = 0, pen = 0;
      const n = order.length, lastOf = {};
      order.forEach((p, i) => (lastOf[p.team] = i));
      order.forEach((p, i) => {
        const q = 1 + Math.floor(4 * i / Math.max(1, n)), mine = () => (p.team === 'home' ? h - a : a - h);
        const before = mine(); p.team === 'home' ? (h += p.pts) : (a += p.pts); const after = mine();
        if (p.kind === 'fg' && q === 4 && after <= -4 && lastOf[p.team] === i) pen += 6;
        if (p.kind === 'fg' && q === 4 && before <= -4 && before >= -8 && i >= n - 2) pen += 3;
        if (p.pts === 8 && !TWO_PT.includes(before + 6)) pen += 8;
        if (p.kick && !(i === 0 || order[i - 1].team !== p.team || (q === 3 && 1 + Math.floor(4 * (i - 1) / n) <= 2))) pen += 8;
        if (p.kind === 'sf' && q === 1 && i === 0) pen += 0.5;
      });
      if (g.ot && order.length && h !== a) pen += 100; // regulation has to end tied before an overtime winner
      return pen;
    }
    // both teams' scoring as one log: realistic order, quarters, game clock, running score and notes
    let otWinner = g.ot ? g.winner : null;
    let best = [], bestPen = Infinity;
    for (let tries = 0; tries < 30 && bestPen >= 8; tries++) {
      const plays = [...scoringPlays('home', hs - (otWinner === 'home' ? 3 : 0)), ...scoringPlays('away', as - (otWinner === 'away' ? 3 : 0))];
      for (let k = 0; k < 300 && bestPen > 0; k++) { const o = shuffle(plays.slice()), pen = flowPenalty(o); if (pen < bestPen) { best = o; bestPen = pen; } }
    }
    const n = best.length, quarters = best.map((p, i) => 1 + Math.floor(4 * i / Math.max(1, n)));
    const times = []; for (let q = 1; q <= 4; q++) { const k = quarters.filter(x => x === q).length; times.push(...Array.from({ length: k }, () => rnd(5, 895)).sort((x, y) => y - x)); }
    best.forEach((p, i) => { // a kickoff return comes seconds after the score before it (or on a kickoff that starts a half)
      if (!p.kick) return;
      const sameQ = i > 0 && quarters[i - 1] === quarters[i];
      times[i] = sameQ ? Math.max(3, times[i - 1] - rnd(10, 16)) : 900 - rnd(10, 16);
      for (let j = i + 1; j < n && quarters[j] === quarters[i]; j++) if (times[j] >= times[j - 1]) times[j] = Math.max(1, times[j - 1] - rnd(30, 120));
    });
    const seq = best.map((p, i) => ({ p, q: quarters[i], t: times[i] }));
    if (LV) { // 🎮 the decided plays go in at their times, and the final score (and any overtime) comes from everything
      for (const x of LV.extras || []) seq.push({ p: { team: x.team, pts: x.pts, kind: x.kind, yds: x.yds, text: x.text, pick6: x.pick6, fumble: x.fumble, fixed: true, note: x.note,
        who: (x.who || []).map(s => (s === 'K' ? R[x.team].kicker : R[x.team].P[s])).filter(Boolean) }, q: x.q, t: x.t });
      seq.sort((x, y) => x.q - y.q || y.t - x.t);
      hs = sum(seq.filter(x => x.p.team === 'home').map(x => x.p.pts)); as = sum(seq.filter(x => x.p.team === 'away').map(x => x.p.pts));
      if (hs === as && LV.final) { ot = true; otWinner = rand() < 1 / (1 + Math.exp(-(E.eh - E.ea) / 7)) ? 'home' : 'away'; otWinner === 'home' ? (hs += 3) : (as += 3); }
      Object.assign(g, { hs, as, ot, winner: hs > as ? 'home' : 'away' }); g.loser = g.winner === 'home' ? 'away' : 'home'; g.ws = Math.max(hs, as); g.ls = Math.min(hs, as);
    }
    let h = 0, a = 0, decisive = -1;
    const maxDown = { home: 0, away: 0 };
    const log = seq.map(({ p, q, t }) => {
      const before = p.team === 'home' ? h - a : a - h;
      p.team === 'home' ? (h += p.pts) : (a += p.pts);
      maxDown.home = Math.max(maxDown.home, a - h); maxDown.away = Math.max(maxDown.away, h - a);
      const after = p.team === 'home' ? h - a : a - h;
      let text = p.kind === 'fg' && !p.fixed ? `${p.who[0].name} ${p.yds}-yd field goal` : p.text;
      if (p.pts === 6 && !p.fixed) { text += TWO_PT.includes(after) ? ' (2-pt try failed)' : ' (XP missed)'; p.xpMiss = !TWO_PT.includes(after); }
      if (p.pts === 8 && !p.fixed) text += ' (2-pt conversion good)';
      return { ...p, text, q, t, h, a, before, after };
    });
    log.forEach((p, i) => { if (p.team === g.winner && p.before <= 0 && p.after > 0) decisive = i; });
    if (otWinner) {
      const t = rnd(30, 590), yds = rnd(24, 52);
      otWinner === 'home' ? (h += 3) : (a += 3);
      log.push({ team: otWinner, pts: 3, kind: 'fg', yds, who: [R[otWinner].kicker], q: 'OT', t, h, a, text: `${R[otWinner].kicker.name} ${yds}-yd walk-off field goal 🦵`, note: 'Wins it in overtime' });
    } else if (decisive >= 0 && log[decisive].q === 4 && g.ws - g.ls <= 8) {
      const d = log[decisive];
      if (decisive === log.length - 1 && !d.kick && !LV) d.t = Math.min(d.t, rnd(3, 119));
      if (!d.fixed) d.note = d.t <= 120 ? (decisive === log.length - 1 && d.kind === 'fg' && d.t <= 10 ? 'Walk-off field goal' : 'Game-winning drive 🏁') : 'Go-ahead score';
    }
    log.forEach(p => (p.when = p.q === 'OT' ? `OT ${clock(p.t)}` : `Q${p.q} ${clock(p.t)}`));

    // ---------- box score, built around the scoring plays: a player's TDs (with their yards) are part of his line ----------
    const avg = (...ps) => ps.reduce((x, p) => x + p.gr, 0) / ps.length;
    const tempoPlays = t => (t === 'hurry' ? 1.12 : t === 'grind' ? 0.9 : 1);
    const box = {};
    for (const t of ['home', 'away']) {
      const o = t === 'home' ? 'away' : 'home', M = R[t], X = R[o].P, P = M.P, mine = log.filter(p => p.team === t), BO = M.O, BD = M.D;
      const pts = t === 'home' ? hs : as, oppPts = t === 'home' ? as : hs, pace = tempoPlays(plan[t].tempo) * Math.sqrt(tempoPlays(plan[o].tempo));
      const oppDB = avg(X.DB1, X.DB2), oppDL = avg(X.DL1, X.DL2), oppFront = avg(X.DL1, X.DL2, X.LB), wrs = avg(P.WR1, P.WR2, P.TE);
      const tdMap = kind => { const m = new Map(); for (const p of mine) if (p.kind === kind) { const w = p.who[kind === 'pass' ? 1 : 0]; m.set(w, (m.get(w) || []).concat(p.yds || 0)); } return m; };
      // passing
      const recTD = tdMap('pass'), passTD = mine.filter(p => p.kind === 'pass').length, tdPassYds = sum(mine.filter(p => p.kind === 'pass').map(p => p.yds));
      const att = clamp(Math.round((33 + BO.att + randn() * 5 + (oppPts - pts) * 0.3) * pace * (wx.pass < 1 ? 0.95 : 1)), 14, 60);
      const cmp = Math.max(passTD, Math.round(att * clamp(0.62 + (P.QB.gr - 50) * 0.0018 - (oppDB - 50) * 0.0012 + BO.cmp + BD.cmp + randn() * 0.05, 0.4, 0.84)));
      const boost = clamp(1 + (pts - 22) / 80, 0.7, 1.4);
      const perCmp = clamp(10.8 + (P.QB.gr - 50) * 0.03 + (wrs - 50) * 0.02 - (oppDB - 50) * 0.02 + BO.ypc + BD.ycp + randn() * 1.2, 6, 18) * boost * wx.pass;
      const sixes = log.filter(p => p.team === o && p.pick6).length, scoops = log.filter(p => p.team === o && p.fumble).length;
      const int = Math.max(sixes, Math.min(4, poisson(clamp(0.8 - (P.QB.gr - 50) * 0.012 + (oppDB - 50) * 0.01 + BO.int + BD.int, 0.1, 2.2))));
      const fum = Math.max(scoops, Math.min(3, poisson(wx.kind === 'snow' || wx.kind === 'rain' ? 0.7 : 0.45)));
      const sacked = Math.min(9, poisson(clamp((2.3 + (oppDL - 50) * 0.035 - (P.OL.gr - 50) * 0.03) * BO.sk * BD.sk, 0.3, 7)));
      let sackYds = 0; for (let i = 0; i < sacked; i++) sackYds += rnd(4, 10);
      // receiving: the TD catches with their yards, then the other catches by target share, sharing the rest of the
      // day's yards (at least 3 a catch), by each player's yards per catch
      const target = Math.max(30, Math.round(cmp * perCmp));
      const other = handOut(cmp - passTD, M.receivers);
      const who = [...new Set([...recTD.keys(), ...other.keys()])];
      const raw = who.map(p => ({ p, k: other.get(p) || 0, y: (other.get(p) || 0) * M.ypr.get(p) * Math.max(0.3, 1 + randn() * 0.3) }));
      const left = Math.max(3 * (cmp - passTD), target - tdPassYds), tot = raw.reduce((x, r) => x + r.y, 0) || 1;
      const rec = raw.map(r => {
        const tds = recTD.get(r.p) || [], rest = r.k ? Math.max(3 * r.k, Math.round(r.y * left / tot)) : 0;
        return { name: r.p.name, n: tds.length + r.k, yds: sum(tds) + rest, td: tds.length, lng: Math.max(0, ...tds, r.k ? Math.min(rest, Math.round(rest / r.k * (1.4 + rand() * 1.2))) : 0) };
      }).sort((x, y) => y.yds - x.yds);
      const pyd = sum(rec.map(r => r.yds));
      // rushing: the TD runs with their yards, then the other carries split between the back and the QB
      const runTD = tdMap('run'), carries = clamp(Math.round((26 + BO.car + randn() * 4 + (pts - oppPts) * 0.25) * pace + wx.run * 30), 10, 48);
      const car = new Map([...runTD].map(([p]) => [p, 0]));
      for (const [p, k] of handOut(Math.max(0, carries - sum([...runTD.values()].map(v => v.length))), M.rushers)) car.set(p, k);
      const rush = [...car].map(([p, k]) => {
        const tds = runTD.get(p) || [], ypc = p === M.qb ? 3.5 + Math.min(3, M.qbRush / 400) : 4.2 + (P.OL.gr - 50) * 0.02 + (p.gr - 50) * 0.012 - (oppFront - 50) * 0.012 + BD.ypc;
        const rest = k ? Math.max(-k, Math.round(k * ypc * (1 + randn() * 0.25))) : 0;
        return { name: p.name, n: tds.length + k, yds: sum(tds) + rest, td: tds.length, qb: p === M.qb, lng: Math.max(0, ...tds, k ? Math.min(Math.max(rest, 1), Math.round(Math.max(1, ypc) * (1.8 + rand() * 2.4))) : 0) };
      }).sort((x, y) => y.n - x.n);
      const ryd = sum(rush.map(r => r.yds));
      // kicking
      const fg = mine.filter(p => p.kind === 'fg'), xpm = mine.filter(p => p.pts === 7).length;
      const total = pyd - sackYds + ryd, tds = mine.filter(p => p.kind === 'pass' || p.kind === 'run').length;
      box[t] = {
        pts, qb: { name: P.QB.name, cmp, att, yds: pyd, td: passTD, int, sacked, lng: Math.max(0, ...rec.map(r => r.lng)) }, rush, rec,
        kick: { name: M.kicker.name, fgm: fg.length, fga: fg.length + (rand() < (wx.kind === 'snow' || wx.kind === 'wind' ? 0.4 : 0.2) ? 1 : 0), lng: fg.length ? Math.max(...fg.map(p => p.yds)) : 0, xpm, xpa: xpm + mine.filter(p => p.xpMiss).length },
        team: { fd: Math.max(tds, Math.round(total / 15.5 + randn() * 1.5)), total, pass: pyd - sackYds, rush: ryd, to: int + fum, sacks: `${sacked}-${sackYds}`, plays: att + carries + sacked },
        fum,
      };
    }
    // time of possession by plays run
    const ph = box.home.team.plays, pa = box.away.team.plays, topH = Math.round(3600 * ph / (ph + pa) + randn() * 60);
    box.home.team.top = clock(topH); box.away.team.top = clock(3600 - topH);
    // defense: tackles, sacks, interceptions, forced fumbles and TDs, credited to each defense's cards
    for (const t of ['home', 'away']) {
      const o = t === 'home' ? 'away' : 'home', M = R[t], P = M.P, ob = box[o], D = new Map();
      const row = p => { if (!D.has(p)) D.set(p, { name: p.name, slot: p.slot, tkl: 0, sck: 0, int: 0, ff: 0, td: 0 }); return D.get(p); };
      // about 55% of the tackles: the rest go to the other six defenders, who aren't cards
      const tacklers = [{ p: P.LB, w: 0.32 }, { p: P.DB1, w: 0.22 }, { p: P.DB2, w: 0.2 }, { p: P.DL1, w: 0.13 }, { p: P.DL2, w: 0.13 }];
      for (const [p, k] of handOut(Math.round((ob.rush.reduce((x, r) => x + r.n, 0) + ob.qb.cmp) * 0.55), tacklers)) row(p).tkl += k;
      for (const [p, k] of handOut(ob.qb.sacked, M.strippers)) { row(p).sck += k; row(p).tkl += k; }
      let picks = 0;
      for (const p of log) if (p.team === t && p.pick6) { row(p.who[0]).int++; picks++; }
      for (const [p, k] of handOut(ob.qb.int - picks, M.hawks)) row(p).int += k;
      for (const [p, k] of handOut(ob.fum, M.strippers)) row(p).ff += k;
      for (const p of log) if (p.team === t && (p.kind === 'def' || p.kind === 'ret') && p.who[0]) { const r = row(p.who[0]); if (p.kind === 'def') r.td++; else r.ret = (r.ret || 0) + 1; }
      box[t].def = REQUIRED.map(([s]) => P[s]).filter(p => D.has(p)).map(p => D.get(p));
      box[t].ret = [...D.values()].filter(r => r.ret).map(r => ({ name: r.name, td: r.ret }));
    }
    // player of the game, from the winner's box score
    const W = box[g.winner], score = [];
    score.push({ name: W.qb.name, v: 2 + W.qb.yds / 50 + W.qb.td * 4 - W.qb.int * 3, line: `${W.qb.cmp}/${W.qb.att}, ${W.qb.yds} yds, ${W.qb.td} TD${W.qb.int ? `, ${W.qb.int} INT` : ''}` });
    for (const r of W.rush) if (!r.qb) score.push({ name: r.name, v: r.yds / 20 + r.td * 5, line: `${r.n} car, ${r.yds} yds${r.td ? `, ${r.td} TD` : ''}` });
    for (const r of W.rec) score.push({ name: r.name, v: r.yds / 20 + r.td * 5, line: `${r.n} rec, ${r.yds} yds${r.td ? `, ${r.td} TD` : ''}` });
    for (const r of W.def) score.push({ name: r.name, v: r.int * 3 + r.sck * 2.5 + r.ff * 2 + r.td * 6 + r.tkl * 0.15, line: [r.tkl && `${r.tkl} tkl`, r.sck && `${r.sck} sacks`, r.int && `${r.int} INT`, r.ff && `${r.ff} FF`, r.td && `${r.td} TD`].filter(Boolean).join(', ') });
    const mvp = score.sort((x, y) => y.v - x.v)[0];
    // keep the saved game small: names instead of player objects
    const out = log.map(({ team, pts, kind, text, note, q, t, when, h, a, pick6 }) => ({ team, pts, kind, text, note, q, t, when, h, a, pick6 }));
    const edges = { home: E.edges.home.notes, away: E.edges.away.notes };
    return { hs, as, ot, winner: g.winner, comeback: maxDown[g.winner] >= 10 ? maxDown[g.winner] : 0, homeWin: E.homeWin, log: out, box, mvp: { name: mvp.name, side: g.winner, line: mvp.line },
      plans: plan, edges, wx: { kind: wx.kind, text: wx.text, at: st ? st.n : null }, coach: { home: homeSide.cards.HC?.n || null, away: awaySide.cards.HC?.n || null } };
  }

  // ---------- 🤖 bots: computer teams built to an overall rating, with a random game plan ----------
  const BOTS = {
    rookie: { name: 'Rookie', team: 'Scout Team', abbr: 'SCT', ovr: [45, 45], pay: 10 }, // 🐣 for brand-new teams (a new season's starter teams are about 45)
    easy: { name: 'Easy', team: 'Practice Squad', abbr: 'PRAC', ovr: [70, 70], pay: 20 },
    medium: { name: 'Medium', team: 'Pro Bowlers', abbr: 'PRO', ovr: [85, 85], pay: 30 },
    hard: { name: 'Hard', team: 'Hall of Famers', abbr: 'HOF', ovr: [95, 99], pay: 50 },
  };
  // A bot win pays more the less likely it was: a new team beating the Easy bot earns a lot, a stacked team beating it
  // earns 3. No limit at all, so time spent pays off.
  const botOdds = (cards, level) => { const B = BOTS[level], ovr = (B.ovr[0] + B.ovr[1]) / 2; return expected(cards, Object.fromEntries(SLOTS.map(([s]) => [s, { gr: ovr }]))).homeWin; };
  const botPay = (cards, level) => BOTS[level].pay; // a flat amount a win, by bot (doubled for rookies in permanent mode)

  // ⚔ Competitive lineups: a second lineup for competitive games (double points). Just the eleven players (no coach or
  // stadium), and the cards' rarities have to fit a budget, with at most one Mythic, so you pick where your stars go.
  const COMP = { budget: 24, cost: { common: 0, rare: 1, epic: 2, legendary: 4, mythic: 6 }, maxMythic: 1, mult: 2 };
  const costOf = c => COMP.cost[rarityOf(c.gr).key];
  const compCost = cards => REQUIRED.reduce((s, [slot]) => s + (cards[slot] ? costOf(cards[slot]) : 0), 0);
  const mythics = cards => REQUIRED.filter(([s]) => cards[s] && cards[s].gr >= 99).length;
  function compCheck(cards) { // what's wrong with a competitive lineup, or null if it's good to go
    if (!REQUIRED.every(([s]) => cards[s])) return 'Fill all 11 spots in your competitive lineup first.';
    if (mythics(cards) > COMP.maxMythic) return 'A competitive lineup can only have one Mythic.';
    const c = compCost(cards); if (c > COMP.budget) return `Your competitive lineup costs ${c}: the budget is ${COMP.budget}.`;
    return null;
  }
  // the best competitive lineup from a collection: the best card at every spot, then cheaper cards wherever they cost the
  // least grade per budget point saved, until it fits
  function compBest(all) {
    const pid = c => c.k.split('|')[0], by = Object.fromEntries(REQUIRED.map(([s, g]) => [s, all.filter(c => c.g === g).sort((a, b) => b.gr - a.gr)]));
    const pick = {}, used = new Set();
    for (const [s] of REQUIRED) { const c = by[s].find(x => !used.has(pid(x))); if (c) { pick[s] = c; used.add(pid(c)); } }
    for (let n = 0; n < 80 && (compCost(pick) > COMP.budget || mythics(pick) > COMP.maxMythic); n++) {
      const tooMany = mythics(pick) > COMP.maxMythic; let best = null;
      for (const [s] of REQUIRED) {
        const cur = pick[s]; if (!cur || (tooMany && cur.gr < 99)) continue;
        const c = by[s].find(x => costOf(x) < costOf(cur) && !(used.has(pid(x)) && pid(x) !== pid(cur))); if (!c) continue;
        const loss = (cur.gr - c.gr) / (costOf(cur) - costOf(c));
        if (!best || loss < best.loss) best = { s, c, loss };
      }
      if (!best) break;
      used.delete(pid(pick[best.s])); pick[best.s] = best.c; used.add(pid(best.c));
    }
    return pick;
  }
  const randomPlan = (rand = Math.random) => { const k = o => Object.keys(o)[Math.floor(rand() * Object.keys(o).length)]; return { off: k(TACTICS.off), def: k(TACTICS.def), tempo: k(TACTICS.tempo) }; };
  // a bot mostly (80%) plays one of its two best-suited plans on each side, and now and then anything
  function suitedPlan(C, rand = Math.random) {
    const top = FIT => Object.keys(FIT).sort((a, b) => planFit(C, b) - planFit(C, a))[rand() < 0.6 ? 0 : 1], any = randomPlan(rand);
    return { off: rand() < 0.8 ? top(OFF_FIT) : any.off, def: rand() < 0.8 ? top(DEF_FIT) : any.def, tempo: any.tempo };
  }
  function makeBot(pools, level, rand = Math.random) {
    const B = BOTS[level]; if (!B) throw new Error('No such bot.');
    const target = B.ovr[0] + Math.round(rand() * (B.ovr[1] - B.ovr[0]));
    const all = Object.fromEntries(GROUPS.map(g => [g, Object.values(pools[g]).flat()]));
    const pid = c => c.k.split('|')[0];
    let best = null, bestD = Infinity;
    for (let tries = 0; tries < 40 && bestD > 0; tries++) { // cards near the target grade, kept if the overall lands closest
      const cards = {}, used = new Set();
      for (const [s, g] of SLOTS) {
        const free = all[g].filter(c => !used.has(pid(c))); if (!free.length) continue;
        const near = free.filter(c => Math.abs(c.gr - target) <= 3);
        const list = near.length ? near : free.sort((a, b) => Math.abs(a.gr - target) - Math.abs(b.gr - target)).slice(0, 8);
        const c = list[Math.floor(rand() * list.length)]; cards[s] = { ...c }; used.add(pid(c));
      }
      const d = Math.abs(ratings(cards).ovr - target);
      if (d < bestD) { best = cards; bestD = d; }
    }
    return { name: `${B.name} bot`, team: B.team, abbr: B.abbr, cards: best, ovr: ratings(best).ovr, level, tactics: suitedPlan(best, rand) };
  }

  // ---------- 📅 season: take over a real franchise's schedule this season (like 17-0) ----------
  // L = { season, teams: [{ t, name, nick, conf }], off: {t: pts}, def: {t: pts allowed}, lg, sched: {t: [{ week, opp, home }]} }
  // Your coach counts (in your points scored and allowed) and so does your stadium's home field in home games.
  const SEASON_REWARD = { played: 100, playoffs: 200, champ: 300, perfect: 1000 };
  // 📅 the better the team, the harder its schedule: past a 4-point margin, only 28% of the rest counts
  const schedHandicap = C => { const R = ratings(C), m = R.ppg - R.pa; return m > 4 ? (m - 4) * 0.72 : 0; };
  // and the Super Bowl (played live) is against a bot near its level
  const sbLevel = C => { const o = ratings(C).ovr; return o >= 90 ? 'hard' : o >= 72 ? 'medium' : 'easy'; };
  // opts: handicap (points a game the opponents get), perfect (never lose), sb: 'live' (stop at the Super Bowl, to be played live)
  function simSeason(cards, L, F, seed, opts = {}) {
    const rand = rng(seed), R = ratings(cards), hc = (opts.handicap || 0) / 2;
    const randn = () => { let u = 0, v = 0; while (!u) u = rand(); while (!v) v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const realScore = x => { x = Math.max(0, Math.round(x)); return x === 1 ? (rand() < 0.5 ? 0 : 3) : x; };
    const winP = m => 0.5 * (1 + erf(m / (SD * Math.SQRT2) / Math.SQRT2));
    const conf = t => L.teams.find(x => x.t === t)?.conf;
    function playOne(opp, where, canTie) {
      const h = where === 'home' ? R.hfa / 2 : where === 'away' ? -HFA / 2 : 0;
      const me = R.ppg + (L.def[opp] - L.lg) / 2 + h - hc, them = R.pa + (L.off[opp] - L.lg) / 2 - h + hc;
      let a = realScore(me + randn() * SD), b = realScore(them + randn() * SD), ot = false, tie = false;
      if (opts.perfect && a <= b) a = b + [3, 4, 7, 10][Math.floor(rand() * 4)];
      if (a === b) { // a regular-season overtime can end tied (about 1 in 12), a playoff game can't
        ot = true;
        if (canTie && rand() < 0.08) { tie = true; if (rand() < 0.5) { a += 3; b += 3; } }
        else rand() < winP(me - them) ? (a += 3) : (b += 3);
      }
      return { opp, where, us: a, them: b, w: a > b, tie, ot };
    }
    const games = (L.sched[F] || []).map(g => ({ week: g.week, ...playOne(g.opp, g.home ? 'home' : 'away', true) }));
    const wins = games.filter(g => g.w).length, ties = games.filter(g => g.tie).length, post = [];
    // playoffs by record: 13+ wins = a bye as the top seed, 10–12 = a wild card game first, fewer = home for January
    if (wins >= 10) {
      const net = t => L.off[t] - L.def[t], rank = c => L.teams.filter(x => x.t !== F && x.conf === c).map(x => x.t).sort((x, y) => net(y) - net(x));
      const mine = rank(conf(F)), theirs = rank(conf(F) === 'AFC' ? 'NFC' : 'AFC');
      const path = [{ round: 'Divisional', opp: mine[3], where: 'home' }, { round: `${conf(F)} Championship`, opp: mine[0], where: 'home' }, { round: 'Super Bowl', opp: theirs[0], where: 'neutral' }];
      if (wins < 13) path.unshift({ round: 'Wild Card', opp: mine[2], where: 'away' });
      for (const g of path) {
        if (g.round === 'Super Bowl' && opts.sb === 'live') { post.push({ round: g.round, opp: g.opp, where: g.where, us: 0, them: 0, w: false, pending: true }); break; }
        const r = { round: g.round, ...playOne(g.opp, g.where, false) }; post.push(r); if (!r.w) break;
      }
    }
    return finishRun({ F, season: L.season, games, wins, ties, losses: games.length - wins - ties, post, playoffs: wins >= 10, ovr: R.ovr });
  }
  // a run's result from its games (again after a live Super Bowl)
  function finishRun(s) {
    const sb = s.post[s.post.length - 1], champ = !!sb && sb.round === 'Super Bowl' && sb.w, perfect = champ && s.games.length > 0 && s.wins === s.games.length;
    return { ...s, champ, perfect, pending: !!sb?.pending, reward: perfect ? SEASON_REWARD.perfect : champ ? SEASON_REWARD.champ : s.playoffs ? SEASON_REWARD.playoffs : SEASON_REWARD.played };
  }

  // ---------- 🗓️ seasonal mode: two-week seasons where everyone starts from nothing ----------
  // A season has its own cards, lineup, coins and record. Everyone gets the same free starter pack and SEASON.coins, plus
  // SEASON.daily coins a day; the only pack is the Season pack. Games earn coins and XP, and XP fills a milestone track with
  // permanent rewards, ending in that season's Mythic. The best record against players wins the season (and another Mythic).
  const DAY = 864e5;
  const SEASON = {
    epoch: Date.UTC(2026, 10, 22, 5), days: 14, // Season 1 started Sunday, November 22, 2026 at midnight US Eastern
    firstEnds: Date.UTC(2026, 11, 2, 7) - Date.UTC(2026, 10, 22, 5), // Season 1 was cut short: it ends at midnight Mountain, the night of Tuesday, December 1. Season 2 starts then and still ends December 20, so every later season keeps its dates
    coins: 500, daily: 200, win: 60, loss: 20, // season coins: to start, a day, a game against a player
    xp: { win: 100, loss: 40, botWin: 40, botLoss: 15 }, doubleXp: 3, // the first 3 games of a day give double XP
    milestones: [
      { xp: 250, pts: 500 }, { xp: 600, pack: 'premium' }, { xp: 1000, pts: 1000 }, { xp: 1500, pack: 'legend' },
      { xp: 2100, pts: 2000 }, { xp: 2800, title: 'veteran' }, { xp: 3600, pack: 'legend', n: 2 }, { xp: 4500, mythic: true },
    ],
  };
  // ---------- 🗓️ the season plan: every season has a name, and some have special rules ----------
  // mods: allMythic (every pack card is a Mythic 99), compOnly (every game uses a competitive lineup), era ([from, to]
  // seasons, or 'current': the newest season; only those cards come out of packs), superBowl (the two Super Bowl QBs are the season's Mythics,
  // and their franchises' players come out of packs twice as often).
  // From Season 2 on: bot wins pay coins only BOT_CAP times a day (XP always counts), and there's a 📅 Schedule run a day.
  const SEASONS = {
    1: { name: 'Opening Drive', icon: '🏈', desc: 'The first season: everyone starts from a starter pack and 500 coins.' },
    2: { name: 'Mythic Madness', icon: '🌈', desc: "Every card in every pack is a Mythic 99. Every team is stacked, so styles, perks, game plans and live calls decide it. Hall of Famer bots only.", mods: { allMythic: true, bots: ['hard'], schedule: 'roll' }, legends: ['rice', 'montana'] },
    3: { name: 'The Gauntlet', icon: '⚔', desc: 'Competitive lineups only: every game, bots included, is played with the rarity budget (24, one Mythic, no coach or stadium).', mods: { compOnly: true }, legends: ['white', 'lt'] },
    4: { name: 'Throwback', icon: '📼', desc: 'Only player-seasons from 1999 to 2009 come out of packs.', mods: { era: [1999, 2009] }, legends: ['payton', 'marino'] },
    5: { name: 'Prime Time', icon: '📺', desc: "Playoff season: only the newest season's cards (last year's) come out of packs.", mods: { era: 'current' }, legends: ['barry', 'deion'] },
    6: { name: 'The Big Game', icon: '🏆', desc: "Super Bowl season: the two Super Bowl QBs are the season's Mythics (set once the conference championships are played), and the Super Bowl teams' players come out of packs twice as often.", mods: { superBowl: true } },
  };
  const MORE_NAMES = ['Two-Minute Warning', 'Hail Mary', 'Red Zone', 'Hard Count', 'Fourth and Long', 'Overtime', 'Gridiron', 'Blitz'];
  // 👑 Legends: all-time greats from before the data starts (1999), at their best season, only as season rewards
  // (the Mythic for finishing the track and the champion's). Seasons 2–5 have a themed pair; later seasons go down the list.
  const LEGENDS = [
    { id: 'rice', n: 'Jerry Rice', s: 1995, t: 'SF', g: 'WR', l: '122 rec, 1,848 yds, 15 TD' },
    { id: 'montana', n: 'Joe Montana', s: 1989, t: 'SF', g: 'QB', l: '3,521 pass yds, 26 TD, 8 INT · MVP' },
    { id: 'lt', n: 'Lawrence Taylor', s: 1986, t: 'NYG', g: 'LB', l: '20.5 sacks · MVP' },
    { id: 'white', n: 'Reggie White', s: 1987, t: 'PHI', g: 'DL', l: '21 sacks in 12 games' },
    { id: 'marino', n: 'Dan Marino', s: 1984, t: 'MIA', g: 'QB', l: '5,084 pass yds, 48 TD · MVP' },
    { id: 'payton', n: 'Walter Payton', s: 1977, t: 'CHI', g: 'RB', l: '1,852 rush yds, 14 TD · MVP' },
    { id: 'deion', n: 'Deion Sanders', s: 1994, t: 'SF', g: 'DB', l: '6 INT, 303 return yds, 3 TD · DPOY', sty: { man: 26, zone: -26 } },
    { id: 'barry', n: 'Barry Sanders', s: 1997, t: 'DET', g: 'RB', l: '2,053 rush yds, 11 TD · MVP' },
    { id: 'emmitt', n: 'Emmitt Smith', s: 1995, t: 'DAL', g: 'RB', l: '1,773 rush yds, 25 TD' },
    { id: 'young', n: 'Steve Young', s: 1994, t: 'SF', g: 'QB', l: '3,969 pass yds, 35 TD, 10 INT, 293 rush · MVP' },
    { id: 'jimbrown', n: 'Jim Brown', s: 1963, t: 'CLE', g: 'RB', l: '1,863 rush yds, 12 TD · MVP' },
    { id: 'lott', n: 'Ronnie Lott', s: 1986, t: 'SF', g: 'DB', l: '10 INT' },
    { id: 'winslow', n: 'Kellen Winslow', s: 1980, t: 'SD', g: 'TE', l: '89 rec, 1,290 yds, 9 TD' },
    { id: 'shula', n: 'Don Shula', s: 1972, t: 'MIA', g: 'HC', l: '17-0, the perfect season' },
    { id: 'lombardi', n: 'Vince Lombardi', s: 1962, t: 'GB', g: 'HC', l: '13-1, NFL champions' },
    { id: 'walsh', n: 'Bill Walsh', s: 1984, t: 'SF', g: 'HC', l: '15-1, Super Bowl champions' },
  ].map(L => ({ ...L, k: `legend-${L.id}|${L.s}`, gr: 99, legend: true }));
  const legendCard = id => LEGENDS.find(L => L.id === id);
  const BOT_CAP = 5;
  function seasonPlan(n) {
    const rest = ['emmitt', 'young', 'jimbrown', 'lott', 'winslow', 'shula', 'lombardi', 'walsh'], i = (n - 7) * 2;
    const s = SEASONS[n] || { name: MORE_NAMES[(n - 7) % MORE_NAMES.length], icon: '🗓️', desc: 'A regular season.', legends: [rest[i % rest.length], rest[(i + 1) % rest.length]] };
    // from Season 2: bot coins and XP stop after BOT_CAP wins a day (losses: after BOT_CAP losses), but they pay enough that a
    // week of bot games and schedule runs finishes the track; and live games against players
    return { n, ...s, mods: s.mods || {}, botCap: n >= 2 ? BOT_CAP : null, schedule: n >= 2, livePvp: n >= 2, xp: n >= 2 ? { ...SEASON.xp, botWin: 75, botLoss: 25, run: 100 } : { ...SEASON.xp, run: 0 } };
  }
  const seasonName = n => (n ? `${seasonPlan(n).icon} ${seasonPlan(n).name}` : '');
  // the cards a season's packs come from (sb: the Super Bowl teams once known). 'current' is the newest season the cards have.
  function seasonPools(pools, n, sb = []) {
    const M = seasonPlan(n).mods, out = {};
    const cy = M.era === 'current' ? Math.max(...Object.values(pools.QB).flat().map(c => +c.s).filter(Number.isFinite)) : 0;
    for (const [g, byRar] of Object.entries(pools)) {
      let P = byRar;
      if (M.allMythic) { const top = byRar.mythic.length ? byRar.mythic : byRar.legendary.length ? byRar.legendary : byRar.epic; P = Object.fromEntries(Object.keys(byRar).map(k => [k, top])); }
      if (M.era) {
        const [a, b] = M.era === 'current' ? [cy, cy] : M.era, f = Object.fromEntries(Object.entries(byRar).map(([k, l]) => [k, l.filter(c => +c.s >= a && +c.s <= b)]));
        if (Object.values(f).some(l => l.length)) P = f; // (a position with nothing from those years keeps every card)
      }
      if (M.superBowl && sb.length) P = Object.fromEntries(Object.entries(P).map(([k, l]) => [k, [...l, ...l.filter(c => sb.includes(teamKey(c.t)))]]));
      out[g] = P;
    }
    return out;
  }
  const seasonStart = (n, epoch) => epoch + (n === 2 ? SEASON.firstEnds : (n - 1) * SEASON.days * DAY);
  const seasonNow = (t = Date.now(), epoch = SEASON.epoch) => { if (t < epoch) return 0; const n = Math.floor((t - epoch) / (SEASON.days * DAY)) + 1; return n === 1 && t >= seasonStart(2, epoch) ? 2 : n; };
  const seasonSpan = (n, epoch = SEASON.epoch) => ({ starts: seasonStart(n, epoch), ends: seasonStart(n + 1, epoch) });
  // what a card sells for (n: the season, in seasonal mode). When every card is a Mythic they're not worth much: a pack mustn't sell for more than it costs
  const ALL_MYTHIC_SELL = 5;
  const sellValue = (c, n = 0) => (n && seasonPlan(n).mods.allMythic ? ALL_MYTHIC_SELL : rarityOf(c.gr).sell);
  // what a milestone gives, in words
  const milestoneText = (m, n) => (m.pts ? `${m.pts.toLocaleString()} points` : m.pack ? `${m.n > 1 ? m.n + ' ' : ''}${PACKS[m.pack].name}${m.n > 1 ? 's' : ''}` : m.title ? `"${seasonPlan(n).name} Veteran" title` : `${seasonPlan(n).name} Mythic`);
  // each season's two Mythic editions, the same for everyone: one for finishing the milestones, one for the champion
  // qbs: the Super Bowl season's two QB cards ([AFC champion's, NFC champion's]) once they're known
  function seasonCards(pools, n, qbs = null) {
    // a position first (so it isn't always a defender: they have the most 98+ seasons), then one of its 98+ seasons
    const groups = ['QB', 'RB', 'WR', 'TE', 'DL', 'LB', 'DB'], r = rng(n * 7919 + 17);
    const pick = () => { const g = groups.splice(Math.floor(r() * groups.length), 1)[0], list = [...pools[g].legendary, ...pools[g].mythic].filter(c => c.gr >= 98).sort((a, b) => (a.k < b.k ? -1 : 1)); return list[Math.floor(r() * list.length)]; };
    let a = pick(), b = pick(), tbd = false;
    const P = seasonPlan(n);
    if (P.mods.superBowl) { if (qbs?.length === 2) [a, b] = qbs; else tbd = true; }
    else if (P.legends) [a, b] = P.legends.map(legendCard);
    const nm = seasonPlan(n).name;
    return { tbd, track: { ...a, k: `${a.k}|S${n}`, gr: 99, ed: nm }, champ: { ...b, k: `${b.k}|S${n}C`, gr: 99, ed: `${nm} Champion` } };
  }

  // ---------- 🎮 live games (against bots and against players): the sim stops at key moments and you make the calls ----------
  // One team has the ball each time. Both make a call, hidden from the other: whoever commits second gets a 🔎 pre-snap read
  // of the first call (right 60–88% of the time, by their QB's or linebacker's grade). Each moment offers 5 of the 8 calls
  // a side. The calls meet (LVS), with the cards' grades and styles for them, the coach and ✨ perks. How well it works
  // decides what happens: a big play, a good one, a stop or a disaster. The rest of the game is a normal sim at LIVE.scale ×
  // the scoring, so most of the points come from the calls.
  const LIVE = { scale: 0.35, mult: 2, moments: 7, pvp: 8 };
  // boom: how much of a success is a big play; risk: how much of a failure is a disaster
  const CALLS = {
    run: { off: 1, plan: 'run', icon: '🐂', name: 'Power run', boom: 0.18, risk: 0.08 },
    keeper: { off: 1, plan: 'run', icon: '🏃', name: 'QB keeper', boom: 0.28, risk: 0.14 },
    pass: { off: 1, plan: 'pass', icon: '✈️', name: 'Dropback pass', boom: 0.28, risk: 0.18 },
    fade: { off: 1, plan: 'pass', icon: '🎯', name: 'Back-shoulder fade', boom: 0.36, risk: 0.2 },
    quick: { off: 1, plan: 'quick', icon: '⏱️', name: 'Quick slant', boom: 0.16, risk: 0.1 },
    screen: { off: 1, plan: 'quick', icon: '🪤', name: 'Screen', boom: 0.3, risk: 0.14 },
    deep: { off: 1, plan: 'deep', icon: '🏹', name: 'Go route', boom: 0.6, risk: 0.34 },
    pa: { off: 1, plan: 'deep', icon: '🎭', name: 'Play-action', boom: 0.45, risk: 0.26 },
    blitz: { plan: 'blitz', icon: '⚡', name: 'All-out blitz', boom: 0.15, risk: 0.14 },
    fire: { plan: 'blitz', icon: '🔥', name: 'Fire zone', boom: 0.02, risk: 0.08 },
    box: { plan: 'box', icon: '🧱', name: 'Stack the box', boom: 0.12, risk: 0.04 },
    spy: { plan: 'box', icon: '🕵️', name: 'QB spy', boom: 0, risk: 0 },
    zone: { plan: 'zone', icon: '🕸️', name: 'Cover 2', boom: -0.08, risk: 0.02 },
    prevent: { plan: 'zone', icon: '☂️', name: 'Prevent', boom: -0.22, risk: -0.06 },
    man: { plan: 'man', icon: '🔒', name: 'Press man', boom: 0.1, risk: 0.06 },
    robber: { plan: 'man', icon: '🥷', name: 'Robber', boom: 0, risk: 0.12 },
  };
  const OFF_CALLS = Object.keys(CALLS).filter(k => CALLS[k].off), DEF_CALLS = Object.keys(CALLS).filter(k => !CALLS[k].off);
  // the offense's edge, call against call (about −3 to +3)
  const LVS = {
    run: { blitz: 1.5, fire: 1, box: -3, spy: -1, zone: 2.5, prevent: 3, man: 0, robber: -0.5 },
    keeper: { blitz: 1, fire: -0.5, box: -1.5, spy: -3, zone: 1.5, prevent: 2.5, man: 2.5, robber: 0.5 },
    pass: { blitz: -2, fire: -0.5, box: 2.5, spy: 1.5, zone: -0.5, prevent: 0.5, man: -0.5, robber: -0.5 },
    fade: { blitz: 1, fire: 0, box: 1.5, spy: 1, zone: -2.5, prevent: -1.5, man: 2, robber: -1.5 },
    quick: { blitz: 3, fire: 0.5, box: 0, spy: 0.5, zone: 0, prevent: 2, man: -3, robber: -2.5 },
    screen: { blitz: 3, fire: -1.5, box: -1.5, spy: -2, zone: 1, prevent: 1, man: -1, robber: 1 },
    deep: { blitz: -2, fire: 0, box: 2, spy: 1.5, zone: -3, prevent: -3, man: 1.5, robber: 2.5 },
    pa: { blitz: -1.5, fire: -1, box: 3, spy: 2, zone: 0, prevent: -2.5, man: 1.5, robber: -2 },
  };
  // the moments: what the one with the ball sees (text), and the other (dtext)
  const MOMENTS = {
    redzone: { name: 'Red zone', text: '1st & goal at their 8', dtext: 'They have 1st & goal at your 8', base: 0.5 },
    fourth: { name: '4th down', text: '4th & 2 at their 38', dtext: "They're going for it: 4th & 2 at your 38", base: 0.52, kick: true },
    third: { name: '3rd & long', text: '3rd & 9 at their 36', dtext: 'They have 3rd & 9 at your 36', base: 0.43 },
    backed: { name: 'Backed up', text: '3rd & 6 at your own 4', dtext: "They're pinned: 3rd & 6 at their own 4", base: 0.46 },
    sudden: { name: 'Sudden change', text: 'You just took the ball away: 1st & 10 at their 40', dtext: 'You just turned it over: they have 1st & 10 at your 40', base: 0.5 },
    drive: { name: 'Two-minute drill', text: 'Ball at your 30, the clock running', dtext: 'They have it at their 30, the clock running', base: 0.45 },
  };
  const OPEN_KINDS = ['redzone', 'fourth', 'third', 'backed', 'sudden'];
  // 5 calls a side: one from each plan, and one more
  function callMenu(r) {
    const one = l => l[Math.floor(r() * l.length)], side = list => {
      const plans = [...new Set(list.map(k => CALLS[k].plan))], out = plans.map(p => one(list.filter(k => CALLS[k].plan === p)));
      return list.filter(k => out.includes(k) || k === out[4]).concat(one(list.filter(k => !out.includes(k))));
    };
    return { oc: side(OFF_CALLS), dc: side(DEF_CALLS) };
  }
  // a bot game: 7 moments, the ball going back and forth; the last drive goes to whoever needs it (you, when it's tied)
  // a player game: 8, four each and the same kinds in pairs; who commits first takes turns so it evens out on both sides
  function liveMoments(seed, pvp = false) {
    const r = rng(seed ^ 0x5bd1e995), rnd = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1)), one = l => l[Math.floor(r() * l.length)], menu = () => callMenu(r);
    const A = r() < 0.5 ? 'home' : 'away', B = A === 'home' ? 'away' : 'home';
    if (pvp) {
      const k1 = one(OPEN_KINDS), k2 = one(OPEN_KINDS.filter(k => k !== k1)), T = [[1, rnd(560, 760), k1], [1, rnd(120, 360), k1], [2, rnd(118, 135), 'drive'], [2, rnd(45, 70), 'drive'], [3, rnd(560, 760), k2], [3, rnd(120, 360), k2], [4, rnd(118, 135), 'drive'], [4, rnd(40, 60), 'drive']];
      return T.map(([q, t, kind], i) => { const off = i % 2 ? B : A, dfn = off === 'home' ? 'away' : 'home'; return { q, t, kind, off, first: i % 4 < 2 ? off : dfn, ...menu() }; });
    }
    const ks = [...OPEN_KINDS].sort(() => r() - 0.5);
    return [[1, rnd(520, 780), ks[0]], [1, rnd(90, 300), ks[1]], [2, rnd(400, 650), ks[2]], [2, rnd(50, 100), 'drive'], [3, rnd(300, 620), ks[3]], [4, rnd(360, 620), ks[4]], [4, rnd(60, 105), 'drive']]
      .map(([q, t, kind], i) => ({ q, t, kind, off: i === 6 ? null : i % 2 ? B : A, ...menu() }));
  }
  const lastBall = diff => (diff > 0 ? 'away' : 'home'); // who gets a bot game's last drive (diff: your lead)
  const callsFor = (m, off) => (off ? [...m.oc, ...(MOMENTS[m.kind].kick ? ['kick', 'punt'] : [])] : m.dc);
  // a lineup's grade and style for a call (a QB keeper is about the QB's legs, a spy about the linebacker)
  function callFit(C, key) {
    const c = CALLS[key];
    if (key === 'keeper') { const q = C.QB, legs = q ? Math.max(30, Math.min(105, 30 + (rushOf(q) || 0) / 10)) : BACKUP, f = fitOf(C, 'run', { OL: 0.6, RB: 0.4 }); return { g: 0.6 * legs + 0.4 * f.g, st: 0.4 * f.st + 0.6 * (q ? styleOf(q).run || 0 : 0) }; }
    if (key === 'spy') return fitOf(C, 'box', { LB: 0.7, DL1: 0.15, DL2: 0.15 });
    if (key === 'fade') return fitOf(C, 'pass', { QB: 0.4, WR1: 0.5, OL: 0.1 });
    if (key === 'screen') return fitOf(C, 'quick', { RB: 0.5, QB: 0.2, TE: 0.15, WR2: 0.15 });
    return fitOf(C, c.plan, c.off ? OFF_FIT[c.plan] : DEF_FIT[c.plan]);
  }
  // the perks that matter on a call, for both lineups
  function livePerks(x, offC, defC) { // x: { kind, o, d, offHome }
    const out = { odds: 0, boom: 0, risk: 0, list: [] };
    for (const [C, isOff] of [[offC, true], [defC, false]]) for (const c of Object.values(C)) {
      const p = perkOf(c); if (!p || !p.on(x)) continue;
      const plays = p.g === 'HC' ? p.both || isOff : p.g === 'ST' ? !isOff && !x.offHome : isOffPerk(p.key) === isOff;
      if (!plays) continue;
      out.odds += isOff ? p.odds : -p.odds; out.boom += isOff ? p.boom || 0 : 0; out.risk += p.risk || 0;
      out.list.push({ icon: p.icon, name: p.name, who: c.n, off: isOff });
    }
    out.odds = Math.max(-0.2, Math.min(0.2, out.odds));
    return out;
  }
  // the chance the offense's call works against the defense's
  // (callParts: what it's made of, for the page: the situation, the matchup with the coach's say, grades, styles, perks)
  const ODDS_MIN = 0.08, ODDS_MAX = 0.92;
  function callParts(kind, o, d, offC, defC, offHome = true) {
    const vs = LVS[o][d], mult = coachMult(coachOf(vs > 0 ? offC : defC)), a = callFit(offC, o), b = callFit(defC, d);
    return { base: MOMENTS[kind].base, match: vs * 0.11 * mult, grade: (a.g - b.g) * 0.003, style: (a.st - b.st) * 0.0045, perks: livePerks({ kind, o, d, offHome }, offC, defC).odds };
  }
  function callOdds(kind, o, d, offC, defC, offHome = true) {
    const p = callParts(kind, o, d, offC, defC, offHome);
    return Math.max(ODDS_MIN, Math.min(ODDS_MAX, p.base + p.match + p.grade + p.style + p.perks));
  }
  const LOOKS = {
    blitz: 'Linebackers mugged up in the gaps, nobody deep', fire: 'A lineman standing up, ready to drop', box: 'Eight in the box', spy: 'A linebacker mirroring the QB', zone: 'Two deep safeties, corners playing off', prevent: 'Three safeties way back', man: 'Corners pressed up, one deep safety', robber: 'A safety creeping toward the middle',
    run: 'Heavy set: two tight ends and a fullback', keeper: 'Empty backfield, the QB in shotgun', pass: 'Four wide, a clean pocket set', fade: 'One receiver alone on the boundary', quick: 'Receivers bunched tight, a fast count', screen: 'The back flexed wide, linemen light on their feet', deep: 'Max protect: everyone stays in to block', pa: 'Under center, the back lined up deep',
  };
  // how often the side reading (their QB on offense, their linebacker on defense) reads the other's call right
  const readOdds = (readerOff, cards) => Math.min(0.88, 0.6 + (cards[readerOff ? 'QB' : 'LB']?.gr ?? BACKUP) * 0.0028);
  const liveRead = (call, menu, readerOff, cards, rand = Math.random) => { const rest = menu.filter(x => x !== call); return !CALLS[call] ? call : rand() < readOdds(readerOff, cards) ? call : rest[Math.floor(rand() * rest.length)]; };
  // a bot's call: leans to what its cards do best
  function botCall(menu, C, rand = Math.random) {
    const w = menu.map(k => { const f = callFit(C, k); return Math.exp((f.g + 1.5 * f.st) / 22); }); let x = rand() * w.reduce((a, b) => a + b, 0);
    return menu[w.findIndex(v => (x -= v) <= 0)] || menu[0];
  }
  // what can come of it: [chance, what]. TD / FG for the offense, TO a turnover, OFG / OTD the other team scores on the
  // next drive, D6 a defensive touchdown, SF a safety
  const RESULTS = {
    redzone: { great: [[1, 'TD']], good: [[0.7, 'TD'], [0.3, 'FG']], bad: [[0.6, 'FG'], [0.4, '']], dis: [[0.75, 'TO'], [0.25, 'D6']] },
    fourth: { great: [[1, 'TD']], good: [[0.45, 'TD'], [0.45, 'FG'], [0.1, '']], bad: [[0.4, 'OFG'], [0.6, '']], dis: [[0.35, 'OTD'], [0.2, 'D6'], [0.45, 'OFG']] },
    third: { great: [[1, 'TD']], good: [[0.35, 'TD'], [0.65, 'FG']], bad: [[0.4, 'FG'], [0.6, '']], dis: [[0.75, 'TO'], [0.25, 'D6']] },
    backed: { great: [[1, 'TD']], good: [[0.25, 'TD'], [0.45, 'FG'], [0.3, '']], bad: [[0.5, 'OFG'], [0.5, '']], dis: [[0.5, 'SF'], [0.3, 'D6'], [0.2, 'OTD']] },
    sudden: { great: [[1, 'TD']], good: [[0.45, 'TD'], [0.55, 'FG']], bad: [[0.45, 'FG'], [0.55, '']], dis: [[0.8, 'TO'], [0.2, 'D6']] },
    drive: { great: [[1, 'TD']], good: [[0.45, 'TD'], [0.5, 'FG'], [0.05, '']], bad: [[0.25, 'FG'], [0.75, '']], dis: [[0.75, 'TO'], [0.25, 'D6']] },
  };
  const TD_YDS = { redzone: [1, 8], fourth: [12, 38], third: [12, 36], backed: [60, 96], sudden: [14, 40], drive: [8, 45] }, FG_YDS = { redzone: [20, 27], fourth: [32, 48], third: [38, 53], backed: [34, 52], sudden: [34, 52], drive: [34, 54] };
  // a moment played out. atk / dfn: { cards, abbr, team: 'home' | 'away' } → { off, def, ok, odds, tier, vs, text, perks, extras }
  function liveResolve(m, o, d, atk, dfn, rand = Math.random) {
    const rnd = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1)), one = l => l[Math.floor(rand() * l.length)], extras = [], M = MOMENTS[m.kind];
    const nm = (sd, slot) => sd.cards[slot]?.n || `${sd.abbr} ${slot === 'K' ? 'kicker' : 'backup'}`, at = dt => ({ q: m.q, t: Math.max(2, m.t - dt), note: '🎮' });
    const fg = (sd, [lo, hi], dt = 30) => { const y = rnd(lo, hi); extras.push({ team: sd.team, pts: 3, kind: 'fg', yds: y, who: ['K'], text: `${nm(sd, 'K')} ${y}-yd field goal`, ...at(dt) }); return `${y}-yd field goal`; };
    const td = (sd, call, [lo, hi], dt = 20) => {
      const y = rnd(lo, hi), run = call === 'run' || call === 'keeper', who = call === 'run' ? ['RB'] : call === 'keeper' ? ['QB'] : ['QB', { fade: 'WR1', deep: 'WR1', screen: 'RB', quick: one(['TE', 'WR2']), pa: one(['TE', 'WR1', 'WR2']), pass: one(['WR1', 'WR2', 'TE']) }[call]];
      const text = run ? `${nm(sd, who[0])} ${y}-yd TD run` : `${nm(sd, 'QB')} ${y}-yd TD pass to ${nm(sd, who[1])}`;
      extras.push({ team: sd.team, pts: 7, kind: run ? 'run' : 'pass', yds: y, who, text, ...at(dt) }); return text;
    };
    if (o === 'punt') return { off: o, def: d, ok: null, tier: 'punt', vs: '', text: `🦵 ${atk.abbr} punts. Nobody scores.`, perks: [], extras };
    if (o === 'kick') { const ok = rand() < 0.5; return { off: o, def: d, ok, odds: 50, tier: 'kick', vs: '', text: ok ? `🦵 Good! ${atk.abbr}: ${fg(atk, [54, 57])}.` : `🦵 No good: ${atk.abbr} misses from 55.`, perks: [], extras }; }
    const O = CALLS[o], D = CALLS[d], pk = livePerks({ kind: m.kind, o, d, offHome: atk.team === 'home' }, atk.cards, dfn.cards), p = callOdds(m.kind, o, d, atk.cards, dfn.cards, atk.team === 'home');
    const boom = Math.max(0.03, Math.min(0.85, O.boom + D.boom + pk.boom)), risk = Math.max(0.02, Math.min(0.7, O.risk + D.risk + pk.risk)), u = rand(), ok = u < p;
    const tier = ok ? (u < p * boom ? 'great' : 'good') : (u - p) / (1 - p) < risk ? 'dis' : 'bad';
    let x = rand(), what = ''; for (const [c, w] of RESULTS[m.kind][tier]) { what = w; if ((x -= c) < 0) break; }
    const run = O.plan === 'run', taker = run ? one(['LB', 'DL1']) : one(['DB1', 'DB2']);
    const body = {
      TD: () => `${atk.abbr}: ${td(atk, o, tier === 'great' && m.kind !== 'redzone' ? [Math.round((TD_YDS[m.kind][0] + TD_YDS[m.kind][1]) / 2), TD_YDS[m.kind][1]] : TD_YDS[m.kind])}!`,
      FG: () => (ok ? `The drive stalls after that, and ${atk.abbr} kicks a ${fg(atk, FG_YDS[m.kind])}.` : `${atk.abbr} settles for a ${fg(atk, FG_YDS[m.kind])}.`),
      '': () => (ok ? `But ${atk.abbr}'s drive dies after that.` : m.kind === 'fourth' ? `${atk.abbr} turns it over on downs.` : m.kind === 'backed' || m.kind === 'third' ? `${atk.abbr} punts.` : 'No points.'),
      TO: () => (run ? `${nm(dfn, taker)} rips the ball out: ${dfn.abbr} ball, no points.` : `${nm(dfn, taker)} picks off ${nm(atk, 'QB')}. No points.`),
      OFG: () => `${dfn.abbr} takes it the other way: ${fg(dfn, [28, 48], 35)}.`,
      OTD: () => `${dfn.abbr} takes it the other way: ${td(dfn, one(['run', 'pass', 'quick', 'deep']), [6, 45], 35)}.`,
      D6: () => { const y = rnd(18, 85), text = run ? `${nm(dfn, taker)} ${y}-yd fumble return TD` : `${nm(atk, 'QB')} picked off by ${nm(dfn, taker)}, ${y}-yd pick-six 🦅`; extras.push({ team: dfn.team, pts: 7, kind: 'def', who: [taker], text, ...(run ? { fumble: true } : { pick6: true }), ...at(8) }); return `${text}!`; },
      SF: () => { extras.push({ team: dfn.team, pts: 2, kind: 'sf', who: [], text: `${dfn.abbr} defense: safety`, ...at(8) }); return `${nm(dfn, one(['DL1', 'DL2']))} gets there: safety, ${dfn.abbr}.`; },
    }[what]();
    return { off: o, def: d, ok, odds: Math.round(100 * p), tier, vs: `${O.icon} ${O.name} vs ${D.icon} ${D.name}`, text: body, perks: pk.list, extras };
  }
  // 🔄 a card's back: the game plans (and live calls) it powers, and by about how many points
  const slotsOf = g => SLOTS.filter(([, x]) => x === g).map(([s]) => s);
  function cardFits(c) {
    const mine = slotsOf(c.g), out = [];
    for (const [side, FIT] of [['off', OFF_FIT], ['def', DEF_FIT]]) for (const [k, W] of Object.entries(FIT)) {
      const at = mine.filter(s => W[s]); if (!at.length) continue;
      const st = styleOf(c)[k] || 0, w = Math.max(...at.map(s => W[s]));
      out.push({ side, key: k, name: TACTICS[side][k].name, icon: TACTICS[side][k].icon, pts: ((c.gr - 65) * FIT_G + st * FIT_ST) * w, style: st, as: at.length < mine.length ? at.join('/') : '' });
    }
    return out;
  }

  const out = { sellValue, styleOf, mainStyle, planGr, STYLE_MAX, LEGENDS, legendCard, SEASONS, seasonPlan, seasonName, seasonPools, BOT_CAP, LOOKS, readOdds, liveRead, LIVE, CALLS, LVS, MOMENTS, OFF_CALLS, DEF_CALLS, liveMoments, lastBall, callsFor, callFit, callOdds, callParts, schedHandicap, sbLevel, livePerks, botCall, liveResolve, cardFits, PERKS, perkOf, weakStyle, planFit, fitOf, suitedPlan, coachMult, OFF_FIT, DEF_FIT, avgGr, SEASON, seasonNow, seasonSpan, milestoneText, seasonCards, SLOTS, STAFF, REQUIRED, GROUPS, NAMES, RARITY, rarityOf, PACKS, DAILY, REWARD, GAME_CARD, TEAM_PACK, COLLECTION_PTS, makeCollections, openTeamPack, gameCard, photos, teamKey, SET_CAP, baseKey, TRADE_UP, TRADE_N, tradeUpCard, BACKUP, NO_COACH, HFA, BOTS, botOdds, botPay, COMP, compCost, compCheck, compBest, SEASON_REWARD, TACTICS, DEFAULT_PLAN, VS,
    planOf, randomPlan, makePools, openPack, ratings, expected, simGame, makeBot, simSeason, finishRun };
  if (typeof module !== 'undefined' && module.exports) module.exports = out; else root.VM_UT = out;
})(typeof window !== 'undefined' ? window : globalThis);
