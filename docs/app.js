/* Olheiro — app web. Lê data/nba.json (gerado pelo motor) e, no Ao vivo, a ESPN direto. */
(() => {
'use strict';

const $app = document.getElementById('app');
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const MK = [
  { k: 'pts', n: 'Pontos', s: 'Pontos' },
  { k: 'reb', n: 'Rebotes', s: 'Rebotes' },
  { k: 'ast', n: 'Assistências', s: 'Assist.' },
  { k: 'pra', n: 'PRA', s: 'PRA' },
  { k: 'pts_q1', n: 'Pontos 1Q', s: 'Pontos 1Q' },
  { k: 'reb_q1', n: 'Rebotes 1Q', s: 'Rebotes 1Q' },
  { k: 'ast_q1', n: 'Assist. 1Q', s: 'Assist. 1Q' },
];
const MKN = Object.fromEntries(MK.map((m) => [m.k, m]));
let D = null;          // dados do dia
let P = [];            // jogadores
const S = {};          // estado de cada tela
let liveTimer = null;

// ---------- utilidades ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const br = (x, d = 1) => (x == null || isNaN(x) ? '–' : Number(x).toFixed(d).replace('.', ','));
const odd = (x) => (x ? Number(x).toFixed(2).replace('.', ',') : '–');
const lineTxt = (x) => String(x).replace('.', ',');
const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const dataBR = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const icon = {
  back: '<svg class="ico" viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  bolt: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#667085" stroke-width="2"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>',
  shield: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#667085" stroke-width="2"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/></svg>',
  pin: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#667085" stroke-width="2"><path d="M12 21s-7-6.2-7-11a7 7 0 0114 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  eye: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#4ADE80" stroke-width="3" stroke-linecap="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
};

function team(tid) {
  for (const g of D.games) for (const s of ['home', 'away']) if (g[s].id === tid) return g[s];
  const t = D.teams[tid];
  return t ? { id: tid, abbr: t.abbr, name: t.name, color: t.color, logo: t.logo } : { id: tid, abbr: '?', name: '?', color: '#999', logo: '' };
}
const gameOf = (tid) => D.games.find((g) => g.home.id === tid || g.away.id === tid);
const oppOf = (p) => { const g = gameOf(p.team); return g ? (g.home.id === p.team ? g.away : g.home) : null; };
const isHome = (p) => { const g = gameOf(p.team); return g ? g.home.id === p.team : false; };
const logo = (t, cls = '') => `<img class="logo ${cls}" src="${esc(t.logo)}" alt="${esc(t.abbr)}" loading="lazy">`;
const avatar = (p, big) => `<span class="av${big ? ' big' : ''}"><img class="ph" src="${esc(p.photo)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><img class="tl" src="${esc(team(p.team).logo)}" alt="" loading="lazy"></span>`;
const tint = (hex) => hex + '22';

// valor de uma estatística numa linha do histórico: [data, adv, casa, min, pts, reb, ast, quartos, titular]
function val(row, mk) {
  const [base, q] = mk.split('_q');
  if (q) { const i = { pts: 0, reb: 1, ast: 2 }[base]; return row[7][Number(q) - 1][i]; }
  if (base === 'pra') return row[4] + row[5] + row[6];
  return row[{ pts: 4, reb: 5, ast: 6 }[base]];
}
function posGroup(pos) { pos = (pos || '').toUpperCase(); if (pos === 'C' || pos === 'FC') return 'C'; if (['PG', 'SG', 'G', 'GF'].includes(pos)) return 'G'; return 'F'; }

function analyze(p, mk, line) {
  const L = p.lines[mk];
  if (line == null) line = L ? L.line : null;
  const vals = p.log.map((r) => val(r, mk));
  const cnt = (arr) => ({ h: arr.filter((v) => v > line).length, n: arr.length });
  const opp = oppOf(p);
  const vsOpp = opp ? p.log.filter((r) => r[1] === opp.id).map((r) => val(r, mk)) : [];
  const home = isHome(p);
  const loc = p.log.filter((r) => r[2] === (home ? 1 : 0)).slice(0, 10).map((r) => val(r, mk));
  const l10 = vals.slice(0, 10);
  const avg = l10.length ? l10.reduce((a, b) => a + b, 0) / l10.length : 0;
  return { line, vals, l5: cnt(vals.slice(0, 5)), l10: cnt(l10), l20: cnt(vals.slice(0, 20)), vs: cnt(vsOpp), loc: cnt(loc), home, avg, opp };
}
function matchup(p, mk) {
  const opp = oppOf(p); if (!opp || !D.defense[opp.id]) return null;
  const st = mk.startsWith('reb') ? 'reb' : mk.startsWith('ast') ? 'ast' : 'pts';
  const r = D.defense[opp.id].rank?.[posGroup(p.pos)]?.[st];
  return r ? { rank: 31 - r, nota: Math.max(1, Math.min(10, Math.round(r / 3))) } : null;
}
const rate = (c) => (c.n ? c.h / c.n : 0);
const frac = (c) => `${c.h}/${c.n}`;
const pct = (c) => (c.n ? Math.round((c.h / c.n) * 100) + '%' : '–');

// todas as linhas do dia, já analisadas
let ALL = null;
function allLines() {
  if (ALL) return ALL;
  ALL = [];
  for (const p of P) {
    if (p.inj && /out/i.test(p.inj.status)) continue;
    const g = gameOf(p.team); if (!g || g.state === 'post') continue;
    for (const mk of Object.keys(p.lines)) {
      const L = p.lines[mk]; const a = analyze(p, mk);
      if (a.l10.n < 5) continue;
      const m = matchup(p, mk);
      ALL.push({ p, mk, L, a, m, g, score: rate(a.l10) * 100 + rate(a.l5) * 20 + (a.vs.n ? rate(a.vs) * 10 : 5) + (m ? m.nota : 5) });
    }
  }
  ALL.sort((x, y) => y.score - x.score);
  return ALL;
}

// ---------- carrinho (sua múltipla) ----------
const cart = {
  get() { try { return JSON.parse(localStorage.getItem('olheiro.cart') || '[]'); } catch { return []; } },
  set(v) { try { localStorage.setItem('olheiro.cart', JSON.stringify(v)); } catch {} },
  add(pid, mk, line) { const c = this.get().filter((x) => !(x.pid === pid && x.mk === mk)); c.push({ pid, mk, line }); this.set(c); },
  clear() { this.set([]); },
};

// ---------- peças de tela ----------
function header(title, back = '#/', right = '') {
  return `<div class="bar-top"><div class="row"><a class="icon-btn" href="${back}" aria-label="Voltar">${icon.back}</a><h1>${title}</h1><span style="width:44px">${right}</span></div>`;
}
function chips(list, cur, key, dark) {
  return `<div class="chips">${list.map((x, i) => `<button class="chip${dark ? ' dark' : ''}${i === cur ? ' on' : ''}" data-set="${key}" data-v="${i}">${esc(x)}</button>`).join('')}</div>`;
}
function miniBars(a, n = 10) {
  const v = a.vals.slice(0, n).reverse(); if (!v.length) return '';
  const max = Math.max(...v, a.line) * 1.1 || 1;
  return `<div class="mini">${v.map((x) => `<span style="height:${Math.max(3, (x / max) * 44)}px;background:${x > a.line ? 'var(--bar)' : 'var(--bar-off)'}"></span>`).join('')}<i class="thr" style="bottom:${(a.line / max) * 44}px"></i></div>`;
}
function srcTag(L) { return L.src === 'casa' ? '<span class="tag casa">CASA</span>' : '<span class="tag est">ESTIMADA</span>'; }
function propCard(x, i = 0) {
  const { p, mk, L, a, m } = x; const opp = a.opp;
  return `<div class="card prop rise" style="animation-delay:${i * 40}ms">
    <div class="row" style="gap:10px">
      <a href="#/jogador/${p.id}/${mk}">${avatar(p)}</a>
      <a href="#/jogador/${p.id}/${mk}" style="flex:1;min-width:0"><div class="nm">${esc(p.short || p.name)} <span class="sub">${a.home ? 'vs' : '@'} ${esc(opp ? opp.abbr : '')} · ${esc(p.pos)}</span></div>
      <div class="ln">Mais ${lineTxt(a.line)} ${MKN[mk].n}</div></a>
      <div><div class="odd num">${odd(L.over)}</div>${srcTag(L)}</div>
    </div>
    ${miniBars(a)}
    <div class="ind">
      <div>${icon.bolt}<span>Bateu em ${a.l10.h} dos últimos ${a.l10.n} jogos</span><b class="num">${pct(a.l10)}</b></div>
      <div>${icon.shield}<span>Contra ${esc(opp ? opp.abbr : '–')}: ${a.vs.n ? `${a.vs.h} de ${a.vs.n}` : 'sem jogos na temporada'}</span><b class="num">${pct(a.vs)}</b></div>
      <div>${icon.pin}<span>${a.home ? 'Em casa' : 'Fora'}: ${a.loc.h} de ${a.loc.n}</span><b class="num">${pct(a.loc)}</b></div>
    </div>
    <div class="row" style="justify-content:space-between;border-top:1px solid var(--line2);padding-top:8px">
      <div class="row" style="gap:5px">${m ? `<span class="pill${m.nota >= 7 ? ' g' : ''}">Matchup ${m.nota}/10</span>` : ''}<span class="pill num">Média ${br(a.avg)}</span></div>
      <div class="row" style="gap:6px"><button class="btn soft" data-analise="${p.id}|${mk}">Análise</button><button class="btn" data-add="${p.id}|${mk}">+ Múltipla</button></div>
    </div>
  </div>`;
}
function lineRow(x, i, showGame = true) {
  const { p, mk, a, L } = x;
  return `<a class="rank-row" href="#/jogador/${p.id}/${mk}">
    ${i != null ? `<span class="num" style="width:18px;font-size:12px;font-weight:700;color:${i < 3 ? 'var(--green-d)' : 'var(--mut2)'}">${i + 1}</span>` : ''}
    ${avatar(p)}
    <span style="flex:1;min-width:0"><span style="display:block;font-size:13px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(p.short || p.name)} ${showGame ? `<span class="sub muted" style="font-size:11px;font-weight:500">${a.home ? 'vs' : '@'} ${esc(a.opp ? a.opp.abbr : '')}</span>` : ''}</span>
    <span class="num" style="display:block;font-size:12px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Mais ${lineTxt(a.line)} ${MKN[mk].s}${L.over ? ` · ${odd(L.over)}` : ''}</span></span>
    <span class="hit num${rate(a.l10) >= 0.8 ? ' g' : ''}">${frac(a.l10)}</span>
  </a>`;
}

// ---------- telas ----------
function scrInicio() {
  const lines = allLines();
  const q = (S.busca || '').trim().toLowerCase();
  let html = `<div class="top"><h1><span class="mark">${icon.eye}</span>Início</h1><small class="muted" style="font-size:11px">Atualizado ${hora(D.updated)}</small></div>
  <label class="search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#667085" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input id="busca" placeholder="Busque um time ou jogador…" value="${esc(S.busca || '')}" aria-label="Buscar"></label>`;
  if (q) {
    const ps = P.filter((p) => p.name.toLowerCase().includes(q) || team(p.team).abbr.toLowerCase().includes(q) || team(p.team).name.toLowerCase().includes(q)).slice(0, 30);
    html += `<div class="card" style="margin:12px 16px">${ps.map((p) => `<a class="rank-row" href="#/jogador/${p.id}/pts">${avatar(p)}<span style="flex:1;font-size:13px;font-weight:600">${esc(p.name)} <span class="muted" style="font-size:11px">${esc(team(p.team).abbr)}</span></span></a>`).join('') || '<p class="empty">Nada encontrado nos jogos de hoje.</p>'}</div>`;
    return html;
  }
  html += `<div class="scroll" style="padding-top:14px">${D.games.map((g) => `<a class="game rise" href="#/jogo/${g.id}" style="background:linear-gradient(100deg,${tint(g.away.color)} 0%,#fff 38%,#fff 62%,${tint(g.home.color)} 100%)">
      <span class="tm">${logo(g.away)}${esc(g.away.abbr)}</span>
      <span class="mid">${g.state === 'in' ? `<span class="live-dot"></span>${esc(g.status)}<b class="num">${g.away.score}–${g.home.score}</b>` : g.state === 'post' ? `Final<b class="num">${g.away.score}–${g.home.score}</b>` : `Hoje<b class="num">${hora(g.date)}</b>`}</span>
      <span class="tm">${logo(g.home)}${esc(g.home.abbr)}</span></a>`).join('') || '<p class="empty">Sem jogos hoje.</p>'}</div>
  <div class="quick"><a class="card" href="#/tendencias"><span>Guias rápidos</span><i class="num">${lines.filter((x) => x.a.l10.n >= 8 && x.a.l10.h === x.a.l10.n).length} linhas 10/10</i></a><a class="card" href="#/multiplas"><span>Múltiplas</span><i>do dia</i></a></div>`;

  const guias = [
    { t: '100% forma recente', f: (x) => x.a.l10.n >= 8 && x.a.l10.h === x.a.l10.n && !x.mk.includes('_q') },
    { t: '9/10 com odd 1,20–1,40', f: (x) => x.a.l10.h >= 9 && (!x.L.over || (x.L.over >= 1.2 && x.L.over <= 1.4)) && !x.mk.includes('_q') },
    { t: 'Linhas de 1º quarto', f: (x) => x.mk.includes('_q1') && rate(x.a.l10) >= 0.8 },
    { t: '100% contra o adversário', f: (x) => x.a.vs.n >= 2 && x.a.vs.h === x.a.vs.n && rate(x.a.l10) >= 0.7 },
  ];
  html += `<h2 class="sec">Guias rápidos <a href="#/tendencias">Ver tudo</a></h2><div class="scroll">${guias.map((gd, gi) => {
    const items = []; const seen = new Set();
    for (const x of lines) { if (gd.f(x) && !seen.has(x.p.id)) { items.push(x); seen.add(x.p.id); } if (items.length === 5) break; }
    return `<a class="card guide rise" href="#/tendencias/${gi}"><h3>${icon.bolt}${gd.t}</h3>${items.map((x) => `<div class="row gl"><span class="dot" style="background:${team(x.p.team).color}"></span><span class="t"><b>${esc(x.p.short || x.p.name)}</b> : Mais ${lineTxt(x.a.line)} ${MKN[x.mk].s}</span><span class="num" style="font-weight:600">${frac(gi === 3 ? x.a.vs : x.a.l10)}</span></div>`).join('') || '<p class="muted" style="font-size:12px">Nenhuma linha hoje.</p>'}</a>`;
  }).join('')}</div>`;

  const ms = buildMultis(0).slice(0, 1);
  html += `<h2 class="sec">Múltiplas do dia <a href="#/multiplas">Ver todas</a></h2><div class="list">${ms.map((m) => multiCard(m)).join('') || '<p class="empty">Sem múltiplas fortes hoje.</p>'}</div>`;
  html += `<h2 class="sec">Ferramentas</h2><div class="chips" style="padding-top:0"><a class="chip on" href="#/lesoes">Lesões</a><a class="chip" href="#/defesa">Defesa por posição</a></div>`;
  html += `<p class="note">${D.oddsSource ? `Linhas e odds: ${esc(D.oddsSource)}.` : 'Linhas ESTIMADAS pela média recente. Com a chave da The Odds API, entram as linhas e odds reais das casas.'} Estatísticas: ESPN.</p><div style="height:20px"></div>`;
  return html;
}

function scrJogo(gid) {
  const g = D.games.find((x) => x.id === gid); if (!g) return scrInicio();
  const st = S['jogo' + gid] || (S['jogo' + gid] = { tab: 0, mk: 0, team: 0, qmk: 0 });
  let html = `<div class="bar-top hero" style="--c1:${tint(g.away.color)};--c2:${tint(g.home.color)}"><div class="row"><a class="icon-btn" href="#/" aria-label="Voltar">${icon.back}</a><span style="font-size:12px;font-weight:600;color:var(--mut)">${g.state === 'pre' ? 'Hoje · ' + hora(g.date) : esc(g.status)}${g.venue ? ' · ' + esc(g.venue) : ''}</span><span style="width:44px"></span></div>
    <div class="hero-teams"><span class="tm">${logo(g.away, 'lg')}${esc(g.away.short || g.away.abbr)}<span class="rec num">${esc(g.away.record)}</span></span>
    <span class="mid" style="font-size:12px">${g.state === 'pre' ? '<b style="font-size:20px">@</b>' : `<b class="num" style="font-size:22px">${g.away.score} – ${g.home.score}</b>`}${g.spread ? `<div class="num" style="margin-top:4px">${esc(g.spread)}</div>` : ''}${g.total ? `<div class="num">O/U ${g.total}</div>` : ''}</span>
    <span class="tm">${logo(g.home, 'lg')}${esc(g.home.short || g.home.abbr)}<span class="rec num">${esc(g.home.record)}</span></span></div>
    <div class="tabs">${['Jogador', 'Quartos', 'Múltiplas', 'Lesões'].map((t, i) => `<button class="${st.tab === i ? 'on' : ''}" data-set="jogo${gid}.tab" data-v="${i}">${t}</button>`).join('')}</div></div>`;
  const ps = P.filter((p) => p.team === g.home.id || p.team === g.away.id);
  if (st.tab === 0) {
    const mks = ['Todas', 'Pontos', 'Rebotes', 'Assistências', 'PRA', '1º quarto'];
    html += chips(mks, st.mk, `jogo${gid}.mk`, true);
    let ls = allLines().filter((x) => x.g.id === gid);
    if (st.mk > 0) ls = ls.filter((x) => (st.mk === 5 ? x.mk.includes('_q1') : x.mk === ['', 'pts', 'reb', 'ast', 'pra'][st.mk]));
    const seen = {}; ls = ls.filter((x) => (st.mk === 0 ? ((seen[x.p.id] = (seen[x.p.id] || 0) + 1) <= 2) : true));
    html += `<div class="list">${ls.slice(0, 30).map(propCard).join('') || '<p class="empty">Sem linhas para este jogo.</p>'}</div>`;
  } else if (st.tab === 1) {
    html += quartersHtml(g, ps, st, gid);
  } else if (st.tab === 2) {
    const ms = buildMultis(2).filter((m) => m.games.has(gid)).concat(buildMultis(0).filter((m) => m.games.has(gid)));
    html += `<p class="note">Múltiplas com linhas deste jogo.</p><div class="list">${ms.slice(0, 6).map((m) => multiCard(m)).join('') || '<p class="empty">Sem múltiplas fortes neste jogo.</p>'}</div>`;
  } else {
    html += injuriesHtml([g]);
  }
  return html + '<div style="height:24px"></div>';
}

function quartersHtml(g, ps, st, gid) {
  const T = [g.away, g.home][st.team];
  const names = ['Pontos', 'Rebotes', 'Assistências'];
  let html = `<div class="row" style="justify-content:space-between;padding:10px 16px 0">${chips(names, st.qmk, `jogo${gid}.qmk`).replace('class="chips"', 'class="chips" style="padding:0"')}
    <div style="display:flex;background:var(--line2);border-radius:9px;padding:2px;flex:0 0 auto">${[g.away, g.home].map((t, i) => `<button data-set="jogo${gid}.team" data-v="${i}" style="height:28px;padding:0 10px;border:0;border-radius:7px;font-size:11px;font-weight:700;background:${st.team === i ? '#fff' : 'transparent'}">${esc(t.abbr)}</button>`).join('')}</div></div>`;
  const rows = ps.filter((p) => p.team === T.id).map((p) => {
    const l10 = p.log.slice(0, 10); const q = [0, 1, 2, 3].map((i) => l10.reduce((s, r) => s + r[7][i][st.qmk], 0) / (l10.length || 1));
    return { p, q, tot: q.reduce((a, b) => a + b, 0) };
  }).sort((a, b) => b.tot - a.tot).slice(0, 9);
  const max = Math.max(0.1, ...rows.flatMap((r) => r.q));
  const shade = (v) => { const r = v / max; return r > 0.9 ? ['#32D583', '#053321'] : r > 0.75 ? ['#6CE9A6', '#054F31'] : r > 0.6 ? ['#D1FADF', '#05603A'] : ['#F2F4F7', '#344054']; };
  html += `<div class="card" style="margin:10px 16px 0;overflow:hidden"><div style="display:flex;justify-content:space-between;padding:12px 12px 8px"><b style="font-size:14px">Média por quarto · ${names[st.qmk]}</b><small class="muted">últimos 10</small></div>
    <div class="heat num" style="font-size:10.5px;color:var(--mut2);font-weight:600;text-align:center;border-top:0"><span style="text-align:left">Jogador</span><span>1º Q</span><span>2º Q</span><span>3º Q</span><span>4º Q</span></div>
    ${rows.map((r) => `<a class="heat num" href="#/jogador/${r.p.id}/${['pts', 'reb', 'ast'][st.qmk]}"><span class="row" style="min-width:0;gap:7px"><img src="${esc(r.p.photo)}" alt="" style="width:24px;height:24px;border-radius:50%;object-fit:cover;object-position:top;background:#EEF1F5"><span style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(r.p.short || r.p.name)}</span></span>${r.q.map((v) => { const [bg, fg] = shade(v); return `<span class="c" style="background:${bg};color:${fg}">${br(v)}</span>`; }).join('')}</a>`).join('')}
    <div class="row" style="gap:6px;padding:10px 12px;border-top:1px solid var(--line2);font-size:10.5px;color:var(--mut)">Menor<span style="width:16px;height:10px;border-radius:3px;background:#F2F4F7"></span><span style="width:16px;height:10px;border-radius:3px;background:#D1FADF"></span><span style="width:16px;height:10px;border-radius:3px;background:#6CE9A6"></span><span style="width:16px;height:10px;border-radius:3px;background:#32D583"></span>Maior</div></div>`;
  // melhores linhas por quarto (estimadas pela mediana de cada quarto)
  const best = [];
  for (const p of ps) for (let qi = 0; qi < 4; qi++) for (const b of ['pts', 'reb', 'ast']) {
    const mk = `${b}_q${qi + 1}`; const vals = p.log.slice(0, 10).map((r) => val(r, mk)); if (vals.length < 6) continue;
    const s = [...vals].sort((a, c) => a - c); const med = s[Math.floor(s.length / 2)]; const line = Math.max(0.5, Math.floor(med) - 0.5);
    if (b === 'pts' && line < 3.5) continue; if (b !== 'pts' && line < 1.5) continue;
    const h = vals.filter((v) => v > line).length; if (h >= 8) best.push({ p, qi, b, line, h, n: vals.length, L: p.lines[mk] });
  }
  best.sort((a, b) => b.h / b.n - a.h / a.n);
  html += `<h2 class="sec">Melhores linhas por quarto <small>linha casa ou estimada</small></h2><div class="card" style="margin:0 16px">${best.slice(0, 10).map((x) => `<a class="rank-row" href="#/jogador/${x.p.id}/${x.b}"><span class="pill">${x.qi + 1}Q</span><span class="dot" style="background:${team(x.p.team).color}"></span><span style="flex:1;font-size:12px"><b>${esc(x.p.short || x.p.name)}</b> : Mais ${lineTxt(x.L && x.qi === 0 ? x.L.line : x.line)} ${MKN[x.b].s} ${x.qi + 1}Q</span><span class="hit num g">${x.h}/${x.n}</span></a>`).join('') || '<p class="empty">Nada acima de 8/10 neste jogo.</p>'}</div>`;
  return html;
}

function scrJogador(pid, mk0) {
  const p = P.find((x) => x.id === pid); if (!p) return scrInicio();
  const st = S['pl' + pid] || (S['pl' + pid] = { mk: Math.max(0, MK.findIndex((m) => m.k === mk0)), per: 1, line: null });
  const mk = MK[st.mk].k; const L = p.lines[mk];
  if (st.line == null) st.line = L ? L.line : 0.5;
  const opp = oppOf(p); const g = gameOf(p.team);
  const pers = [['Últimos 5', 5], ['Últimos 10', 10], ['Últimos 20', 20], [`vs ${opp ? opp.abbr : '–'}`, 'vs']];
  const per = pers[st.per][1];
  let rows = per === 'vs' ? p.log.filter((r) => opp && r[1] === opp.id) : p.log.slice(0, per);
  const vals = rows.map((r) => val(r, mk)).reverse(); const rs = [...rows].reverse();
  const n = vals.length, over = vals.filter((v) => v > st.line).length;
  const max = Math.max(1, ...vals, st.line) * 1.1, H = 150;
  const diff = L ? st.line - L.line : 0;
  const oO = L && L.over ? L.over * (1 + diff * 0.12) : null, oU = L && L.under ? L.under * (1 - diff * 0.1) : null;
  const qAvg = [0, 1, 2, 3].map((i) => { const b = mk.split('_')[0]; const idx = { pts: 0, reb: 1, ast: 2 }[b]; return rows.length ? rows.reduce((s, r) => s + (b === 'pra' ? r[7][i][0] + r[7][i][1] + r[7][i][2] : r[7][i][idx]), 0) / rows.length : 0; });
  const qMax = Math.max(...qAvg);
  const avgOf = (rr, i) => (rr.length ? rr.reduce((s, r) => s + r[i], 0) / rr.length : null);
  const vsRows = opp ? p.log.filter((r) => r[1] === opp.id) : [];
  const t = team(p.team);
  let html = `<div class="bar-top" style="background:linear-gradient(180deg,${tint(t.color)} 0%,#fff 100%)"><div class="row"><a class="icon-btn" href="${g ? '#/jogo/' + g.id : '#/'}" aria-label="Voltar">${icon.back}</a><span style="font-size:12px;font-weight:600;color:var(--mut)">${g ? `${esc(g.away.abbr)} @ ${esc(g.home.abbr)} · ${g.state === 'pre' ? hora(g.date) : esc(g.status)}` : ''}</span><span style="width:44px"></span></div>
    <div class="row" style="gap:12px;padding:4px 16px 12px">${avatar(p, true)}<div style="flex:1"><h1 style="margin:0;font-size:19px;font-weight:700">${esc(p.name)}</h1><div class="muted" style="font-size:12px">${esc(p.pos)}${p.jersey ? ' · #' + esc(p.jersey) : ''} · ${esc(t.name)}</div>
    <div class="row" style="gap:5px;margin-top:5px">${p.inj ? `<span class="inj ${/out/i.test(p.inj.status) ? 'out' : 'dtd'}">${esc(injPT(p.inj.status))}${p.inj.type ? ' · ' + esc(p.inj.type) : ''}</span>` : '<span class="inj ok">Sem lesão</span>'}<span class="pill num">${br(avgOf(p.log.slice(0, 10), 3), 0)} min</span></div></div></div></div>`;
  html += chips(MK.map((m) => m.n), st.mk, `pl${pid}.mk`, true);
  html += chips(pers.map((x) => x[0]), st.per, `pl${pid}.per`).replace('class="chips"', 'class="chips" style="padding-top:0"');
  html += `<div class="card pad" style="margin:0 16px">
    <div class="ou num" style="border-bottom:1px solid var(--line2)"><span>Mais ${lineTxt(st.line)}</span><b>${n ? Math.round((over / n) * 100) + '%' : '–'}</b><i>${over}/${n}</i><b style="width:auto">${odd(oO)}</b></div>
    <div class="ou num"><span>Menos ${lineTxt(st.line)}</span><b>${n ? Math.round(((n - over) / n) * 100) + '%' : '–'}</b><i>${n - over}/${n}</i><b style="width:auto">${odd(oU)}</b></div>
    <div class="chart">
      <div class="yl num">${[max, (max * 2) / 3, max / 3, 0].map((v) => `<span>${Math.round(v)}</span>`).join('')}</div>
      ${[1, 2 / 3, 1 / 3].map((f) => `<i class="gr" style="bottom:${f * H + 24}px"></i>`).join('')}
      <i class="ln" style="bottom:${(st.line / max) * H + 24}px"></i>
      ${vals.map((v, i) => `<div class="c"><span style="height:${Math.max(3, (v / max) * H)}px;background:${v > st.line ? 'var(--bar)' : 'var(--bar-off)'}" title="${v}"></span><small>${rs[i][2] ? 'vs' : '@'}<br>${esc(team(rs[i][1]).abbr)}</small></div>`).join('') || '<p class="empty" style="flex:1">Sem jogos nesse filtro.</p>'}
    </div>
    <div class="stepper"><button data-step="${pid}|-1" aria-label="Diminuir linha">−</button><div><small>Linha</small><span class="num">${lineTxt(st.line)}</span></div><button data-step="${pid}|1" aria-label="Aumentar linha">+</button></div>
    <p class="muted" style="font-size:11px;margin:8px 0 0">${L ? (L.src === 'casa' ? 'Linha principal das casas (The Odds API).' : 'Linha estimada pela média recente.') : ''}</p>
  </div>`;
  html += `<div class="card pad" style="margin:12px 16px 0"><div style="display:flex;justify-content:space-between;margin-bottom:8px"><b style="font-size:14px">Média por quarto</b><small class="muted">${MKN[mk.split('_')[0]].n} · ${pers[st.per][0]}</small></div>
    <div class="qgrid num">${qAvg.map((v, i) => `<div class="${v === qMax && v > 0 ? 'best' : ''}"><small>${i + 1}º Q</small>${br(v)}</div>`).join('')}</div></div>`;
  const line3 = (lab, rr) => `<tr><td style="font-weight:600">${lab}</td><td>${rr.length}</td><td>${br(avgOf(rr, 4))}</td><td>${br(avgOf(rr, 5))}</td><td>${br(avgOf(rr, 6))}</td><td>${br(avgOf(rr, 3), 0)}</td></tr>`;
  html += `<div class="card pad" style="margin:12px 16px 0"><b style="font-size:14px">Estatísticas por jogo</b><table class="stats num"><thead><tr><th>Período</th><th>J</th><th>PTS</th><th>REB</th><th>AST</th><th>MIN</th></tr></thead><tbody>${line3('Filtro', rows)}${opp ? line3('vs ' + opp.abbr, vsRows) : ''}${line3('Últimos 20', p.log)}</tbody></table></div>`;
  html += `<div style="padding:12px 16px 24px;display:grid;grid-template-columns:1fr 1fr;gap:8px"><button class="btn soft wide" data-analise="${pid}|${mk}">Análise da linha</button><button class="btn dark wide" data-add="${pid}|${mk}|${st.line}">+ Múltipla</button></div>`;
  return html;
}
const injPT = (s) => ({ Out: 'Fora', 'Day-To-Day': 'Dúvida', Questionable: 'Dúvida', Doubtful: 'Dúvida', Probable: 'Provável' }[s] || s);

function scrTendencias(g0) {
  const st = S.tend || (S.tend = { f: g0 != null ? Number(g0) + 1 : 0, mk: 0 });
  const fs = ['Todas', '100% recente', '9/10 odd 1,20–1,40', '1º quarto', '100% vs adversário'];
  const mks = ['Todos os mercados', 'Pontos', 'Rebotes', 'Assistências', 'PRA'];
  let ls = allLines();
  if (st.f === 1) ls = ls.filter((x) => x.a.l10.n >= 8 && x.a.l10.h === x.a.l10.n);
  if (st.f === 2) ls = ls.filter((x) => x.a.l10.h >= 9 && (!x.L.over || (x.L.over >= 1.2 && x.L.over <= 1.4)));
  if (st.f === 3) ls = ls.filter((x) => x.mk.includes('_q1'));
  if (st.f === 4) ls = ls.filter((x) => x.a.vs.n >= 2 && x.a.vs.h === x.a.vs.n);
  if (st.mk) ls = ls.filter((x) => x.mk.startsWith(['', 'pts', 'reb', 'ast', 'pra'][st.mk]));
  const top = ls[0];
  let html = `<div class="bar-top"><div class="row" style="padding:6px 16px 0"><div><h1 style="font-size:22px;font-weight:700">Tendências</h1><div class="muted" style="font-size:12px">${D.games.length} jogos · ${allLines().length} linhas · ${hora(D.updated)}</div></div></div>${chips(fs, st.f, 'tend.f', true)}</div>`;
  html += chips(mks, st.mk, 'tend.mk');
  if (top) html += `<a class="alert-hero rise" style="display:block" href="#/jogador/${top.p.id}/${top.mk}"><div class="row" style="justify-content:space-between"><span class="tag" style="background:#4ADE80;color:#000">LINHA MAIS FORTE</span><span style="font-size:11px;color:#AEB6C2">${esc(top.g.away.abbr)} @ ${esc(top.g.home.abbr)} · ${hora(top.g.date)}</span></div>
    <div class="row" style="gap:12px;margin-top:10px">${avatar(top.p)}<div style="flex:1"><div style="font-size:16px;font-weight:700">${esc(top.p.name)}</div><div class="num" style="font-size:13px;color:#D0D5DD">Mais ${lineTxt(top.a.line)} ${MKN[top.mk].n}${top.L.over ? ' · ' + odd(top.L.over) : ''}</div></div><div style="text-align:right"><div class="num" style="font-size:22px;font-weight:700;color:#4ADE80">${frac(top.a.l10)}</div><div style="font-size:10px;color:#AEB6C2">últimos jogos</div></div></div></a>`;
  html += `<h2 class="sec">Ranking de linhas <small>${ls.length} linhas</small></h2><div class="card" style="margin:0 16px">${ls.slice(0, 60).map((x, i) => lineRow(x, i)).join('') || '<p class="empty">Nenhuma linha nesse filtro.</p>'}</div><div style="height:24px"></div>`;
  return html;
}

// múltiplas: 0 duplas, 1 triplas, 2 mesmo jogo, 3 1º quarto
function buildMultis(kind) {
  const key = 'multi' + kind; if (S[key]) return S[key];
  const base = allLines().filter((x) => rate(x.a.l10) >= 0.8 && x.a.l10.n >= 8 && (kind === 3 ? x.mk.includes('_q1') : !x.mk.includes('_q')));
  const best = []; const seen = new Set();
  for (const x of base) { if (!seen.has(x.p.id)) { seen.add(x.p.id); best.push(x); } }
  const cands = best.slice(0, 40);
  const odds = (sel) => (sel.every((s) => s.L.over) ? sel.reduce((a, s) => a * s.L.over, 1) : null);
  const inRange = (o, n) => o == null || (n === 2 ? o >= 1.65 && o <= 1.9 : o >= 1.9 && o <= 3.2);
  const out = [];
  const size = kind === 1 ? 3 : 2;
  for (let i = 0; i < cands.length; i++) for (let j = i + 1; j < cands.length; j++) {
    const a = cands[i], b = cands[j];
    const same = a.g.id === b.g.id;
    if (kind === 2 ? !same : same) continue;
    const combos = size === 2 ? [[a, b]] : cands.slice(j + 1).filter((c) => c.g.id !== a.g.id && c.g.id !== b.g.id).slice(0, 3).map((c) => [a, b, c]);
    for (const sel of combos) {
      const o = odds(sel); if (!inRange(o, sel.length)) continue;
      const joint = jointHits(sel);
      out.push({ sel, odd: o, joint, games: new Set(sel.map((s) => s.g.id)), score: joint.h * 10 + sel.reduce((s, x) => s + x.score, 0) / sel.length });
    }
  }
  out.sort((x, y) => y.score - x.score);
  const used = new Set(); const res = [];
  for (const m of out) { const k = m.sel.map((s) => s.p.id); if (k.some((id) => used.has(id)) && res.length < 6) continue; k.forEach((id) => used.add(id)); res.push(m); if (res.length >= 8) break; }
  S[key] = res; return res;
}
// quantas vezes todas bateram juntas nos últimos 10 (por data, aproximado: i-ésimo jogo de cada um)
function jointHits(sel) {
  let h = 0; const n = Math.min(10, ...sel.map((s) => s.a.vals.length));
  for (let i = 0; i < n; i++) if (sel.every((s) => s.a.vals[i] > s.a.line)) h++;
  return { h, n };
}
function multiCard(m, i = 0) {
  const g0 = m.sel[0].g; const one = m.games.size === 1;
  return `<div class="card pad rise" style="animation-delay:${i * 50}ms"><div class="row" style="justify-content:space-between;padding-bottom:8px"><div><div style="font-size:12.5px;font-weight:600">${m.sel.length === 2 ? 'Dupla' : 'Tripla'}${one ? ' · mesmo jogo' : ''}</div><div class="muted" style="font-size:11px">${one ? `${esc(g0.away.abbr)} @ ${esc(g0.home.abbr)} · ${hora(g0.date)}` : `${m.games.size} jogos · hoje`}</div></div><div style="text-align:right"><div class="num" style="font-size:16px;font-weight:700">${m.odd ? odd(m.odd) : '–'}</div><div class="muted" style="font-size:10px">${m.odd ? 'odd total' : 'odd: conferir na casa'}</div></div></div>
    ${m.sel.map((s) => `<a class="row" href="#/jogador/${s.p.id}/${s.mk}" style="height:32px;border-top:1px solid var(--line2);font-size:12px"><span class="dot" style="background:${team(s.p.team).color}"></span><span style="flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"><b>${esc(s.p.short || s.p.name)}</b> : Mais ${lineTxt(s.a.line)} ${MKN[s.mk].s}</span><span class="num muted">${odd(s.L.over)}</span><span class="num" style="font-weight:700;width:38px;text-align:right">${frac(s.a.l10)}</span></a>`).join('')}
    <div class="row" style="justify-content:space-between;padding-top:8px;border-top:1px solid var(--line2)"><span style="font-size:11px;color:var(--mut)">Todas bateram juntas em <b class="num" style="color:var(--ink)">${m.joint.h}</b> dos últimos ${m.joint.n}</span><button class="btn" data-addmulti="${m.sel.map((s) => s.p.id + '|' + s.mk).join(',')}">Montar</button></div></div>`;
}
function scrMultiplas() {
  const st = S.mult || (S.mult = { tab: 0 });
  const tabs = ['Duplas', 'Triplas', 'Mesmo jogo', '1º quarto', 'Monte a sua'];
  let html = header('Múltiplas') + `<div class="tabs">${tabs.map((t, i) => `<button class="${st.tab === i ? 'on' : ''}" data-set="mult.tab" data-v="${i}">${t}</button>`).join('')}</div></div>`;
  if (st.tab < 4) {
    html += `<p class="note" style="margin-top:12px">Só linhas de 8/10 ou mais. ${D.oddsSource ? 'Duplas com odd total entre 1,65 e 1,90.' : 'Sem odds reais ainda: confira a odd total na casa.'}</p>`;
    html += `<div class="list">${buildMultis(st.tab).map(multiCard).join('') || '<p class="empty">Nenhuma múltipla forte nessa categoria hoje.</p>'}</div>`;
  } else {
    const c = cart.get(); const items = c.map((x) => { const p = P.find((q) => q.id === x.pid); return p ? { p, mk: x.mk, a: analyze(p, x.mk, x.line), L: p.lines[x.mk] || {} } : null; }).filter(Boolean);
    const o = items.every((x) => x.L.over) && items.length ? items.reduce((a, x) => a * x.L.over, 1) : null;
    html += `<div class="card pad" style="margin:12px 16px">${items.map((x) => `<div class="row" style="height:34px;font-size:12px;border-bottom:1px solid var(--line2)"><span class="dot" style="background:${team(x.p.team).color}"></span><span style="flex:1"><b>${esc(x.p.short || x.p.name)}</b> : Mais ${lineTxt(x.a.line)} ${MKN[x.mk].s}</span><span class="num muted">${odd(x.L.over)}</span><span class="num" style="width:38px;text-align:right;font-weight:700">${frac(x.a.l10)}</span></div>`).join('') || '<p class="muted" style="font-size:13px">Toque em "+ Múltipla" em qualquer linha para montar a sua.</p>'}
      ${items.length ? `<div class="row" style="justify-content:space-between;padding-top:10px"><span style="font-size:12px">Juntas: <b class="num">${jointHits(items).h}/${jointHits(items).n}</b> · Odd <b class="num">${o ? odd(o) : 'conferir'}</b></span><button class="btn soft" data-clear="1">Limpar</button></div>` : ''}</div>`;
  }
  return html + '<div style="height:24px"></div>';
}

function injuriesHtml(games) {
  return `<div class="list" style="margin-top:12px">${games.map((g) => {
    const ps = P.filter((p) => (p.team === g.home.id || p.team === g.away.id) && p.inj);
    return `<div class="card" style="overflow:hidden"><div class="row" style="padding:10px 12px;border-bottom:1px solid var(--line2);background:linear-gradient(100deg,${tint(g.away.color)} 0%,#fff 45%,#fff 55%,${tint(g.home.color)} 100%)">${logo(g.away, 'sm')}<b style="flex:1;font-size:12.5px">${esc(g.away.abbr)} @ ${esc(g.home.abbr)}</b><span class="num muted" style="font-size:11px">${hora(g.date)}</span>${logo(g.home, 'sm')}</div>
      ${ps.map((p) => `<a class="rank-row" href="#/jogador/${p.id}/pts">${avatar(p)}<span style="flex:1"><b style="font-size:12.5px">${esc(p.name)}</b><span class="muted" style="display:block;font-size:11px">${esc(p.inj.type || '')}${p.inj.ret ? ' · volta prevista ' + dataBR(p.inj.ret.slice(0, 10)) : ''}</span></span><span class="inj ${/out/i.test(p.inj.status) ? 'out' : /probable/i.test(p.inj.status) ? 'ok' : 'dtd'}">${esc(injPT(p.inj.status))}</span></a>`).join('') || '<p class="muted" style="font-size:12px;padding:10px 12px;margin:0">Nenhum desfalque informado.</p>'}</div>`;
  }).join('')}</div>`;
}
function scrLesoes() { return header('Lesões e escalações') + '</div>' + `<p class="note">Fonte: ESPN · atualizado ${hora(D.updated)}</p>` + injuriesHtml(D.games) + '<div style="height:24px"></div>'; }

function scrDefesa() {
  const st = S.def || (S.def = { pos: 2, stat: 1 });
  const pos = ['G', 'F', 'C'], posN = ['armadores e alas-armadores', 'alas', 'pivôs'], stats = ['pts', 'reb', 'ast'], statN = ['Pontos', 'Rebotes', 'Assistências'];
  const today = new Set(D.games.flatMap((g) => [g.home.id, g.away.id]));
  const rows = Object.entries(D.defense).map(([tid, d]) => ({ tid, v: d.avg?.[pos[st.pos]]?.[stats[st.stat]] })).filter((r) => r.v != null).sort((a, b) => b.v - a.v);
  const mean = rows.reduce((s, r) => s + r.v, 0) / (rows.length || 1);
  let html = header('Defesa por posição') + `<div class="tabs">${['Guards', 'Alas', 'Pivôs'].map((t, i) => `<button class="${st.pos === i ? 'on' : ''}" data-set="def.pos" data-v="${i}">${t}</button>`).join('')}</div></div>`;
  html += chips(statN, st.stat, 'def.stat');
  html += `<p class="note">Quanto cada time cede por jogo a ${posN[st.pos]} em ${statN[st.stat].toLowerCase()}. Verde = defesa fraca, bom para o over.</p>`;
  html += `<div class="card" style="margin:0 16px;overflow:hidden">${rows.map((r, i) => { const t = team(r.tid); const d = r.v - mean; const strong = i < 6; return `<div class="row num" style="height:42px;padding:0 12px;border-bottom:1px solid var(--line2);font-size:12.5px"><span style="width:30px;font-weight:700;color:${strong ? 'var(--green-d)' : 'var(--ink2)'}">${30 - i}º</span>${logo(t, 'sm')}<b style="flex:1">${esc(t.abbr)} ${today.has(r.tid) ? '<span class="muted" style="font-weight:500;font-size:11px">joga hoje</span>' : ''}</b><b style="width:56px;text-align:right">${br(r.v)}</b><span style="width:64px;text-align:right"><span class="pill${strong ? ' g' : ''}">${d >= 0 ? '+' : ''}${br(d)}</span></span></div>`; }).join('')}</div><div style="height:24px"></div>`;
  return html;
}

function scrLigas() {
  const em = [['BRA', 'Brasileirão', 'Futebol'], ['PL', 'Premier League', 'Futebol'], ['UCL', 'Champions League', 'Futebol'], ['NFL', 'NFL', 'Futebol americano'], ['NCAA', 'NCAA Football', 'Futebol americano universitário'], ['NCAA', 'NCAA Basketball', 'Basquete universitário'], ['WNBA', 'WNBA', 'Basquete'], ['MLB', 'MLB', 'Beisebol'], ['NHL', 'NHL', 'Hóquei']];
  return `<div class="top"><div><h1 style="font-size:22px;font-weight:700">Ligas</h1><div class="muted" style="font-size:13px;margin-top:4px">Por enquanto, só a NBA. As outras estão a caminho.</div></div></div>
  <h2 class="sec">Disponível</h2><a class="card row" href="#/" style="margin:0 16px;padding:12px 14px;gap:12px;border:1.5px solid var(--ink)"><span style="width:40px;height:40px;border-radius:11px;background:#FFF1E6;display:flex;align-items:center;justify-content:center"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#E8590C" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3v18M6 5.5c2.5 3 2.5 10 0 13M18 5.5c-2.5 3-2.5 10 0 13"/></svg></span><span style="flex:1"><b style="display:block;font-size:15px">NBA</b><span style="font-size:12px;color:var(--green-d);font-weight:600">Hoje · ${D.games.length} jogos</span></span></a>
  <h2 class="sec">Em breve</h2><div class="card" style="margin:0 16px">${em.map((l) => `<div class="rank-row"><span class="pill" style="width:44px;text-align:center">${l[0]}</span><span style="flex:1"><b style="display:block;font-size:14px;font-weight:600;color:var(--ink2)">${l[1]}</b><span class="muted" style="font-size:11.5px">${l[2]}</span></span><span class="pill">Em breve</span></div>`).join('')}</div><div style="height:24px"></div>`;
}

// ---------- ao vivo (ESPN direto, a cada 60 s) ----------
async function scrAoVivo() {
  $app.innerHTML = `<div class="top"><h1 style="font-size:22px;font-weight:700">Ao vivo</h1></div><p class="empty">Buscando jogos…</p>`;
  let sb;
  try { sb = await (await fetch(`${ESPN}/scoreboard`, { cache: 'no-store' })).json(); } catch { $app.innerHTML = '<p class="empty">Sem conexão com a ESPN agora.</p>'; return; }
  const live = (sb.events || []).filter((e) => e.status.type.state === 'in');
  const sigs = [];
  for (const e of live) {
    let s; try { s = await (await fetch(`${ESPN}/summary?event=${e.id}`, { cache: 'no-store' })).json(); } catch { continue; }
    const comp = e.competitions[0]; const per = e.status.period; const clock = e.status.displayClock || '12:00';
    const [mm, ss] = clock.split(':').map(Number); const left = (mm || 0) + (ss || 0) / 60;
    const prog = Math.min(1, ((per - 1) + (12 - left) / 12) / 4);
    const cs = comp.competitors; const margin = Math.abs(Number(cs[0].score) - Number(cs[1].score));
    const gname = `${cs.find((c) => c.homeAway === 'away').team.abbreviation} × ${cs.find((c) => c.homeAway === 'home').team.abbreviation}`;
    const when = `${per}Q ${clock}`;
    const cur = {};
    for (const side of s.boxscore?.players || []) { const st = side.statistics[0]; for (const a of st.athletes) { if (!a.stats?.length) continue; const m = Object.fromEntries(st.labels.map((l, i) => [l, a.stats[i]])); cur[a.athlete.id] = { pts: +m.PTS || 0, reb: +m.REB || 0, ast: +m.AST || 0, min: +m.MIN || 0, starter: a.starter }; } }
    if (margin >= 20 && per >= 3) {
      sigs.push({ k: 'LAVADA · UNDER', c: ['#1D4ED8', '#E8EFFE'], g: gname, w: when, t: `Diferença de ${margin} pontos`, d: 'Titulares devem ficar fora do 4º quarto. Olhe o under dos titulares na linha ao vivo da casa.' });
      continue; // sem over em lavada
    }
    for (const [pid, c] of Object.entries(cur)) {
      const p = P.find((x) => x.id === pid); if (!p) continue;
      for (const mk of ['pts', 'reb', 'ast', 'pra']) {
        const L = p.lines[mk]; if (!L) continue; const a = analyze(p, mk); if (a.l10.h < 7) continue;
        const now = mk === 'pra' ? c.pts + c.reb + c.ast : c[mk];
        if (prog >= 0.35 && prog <= 0.75 && now < L.line * prog * 0.6) sigs.push({ k: 'COMEÇOU DEVAGAR', c: ['#9A5B00', '#FFF3DC'], g: gname, w: when, t: p.name, d: `Tem ${now} ${MKN[mk].n.toLowerCase()}; bateu ${frac(a.l10)} na linha pré-jogo de ${lineTxt(L.line)}. Confira a linha ao vivo da casa.` });
      }
      if (per === 4 && left >= 9) for (const b of ['pts', 'reb', 'ast']) {
        const v = p.log.slice(0, 10).map((r) => val(r, `${b}_q4`)); if (v.length < 6) continue;
        const sorted = [...v].sort((x, y) => x - y); const ln = Math.max(0.5, Math.floor(sorted[Math.floor(sorted.length / 2)]) - 0.5);
        if ((b === 'pts' && ln < 2.5) || (b !== 'pts' && ln < 0.5)) continue;
        const h = v.filter((x) => x > ln).length; if (h / v.length >= 0.7) sigs.push({ k: `4º QUARTO · ${h}/${v.length}`, c: h / v.length >= 0.8 ? ['#B42318', '#FEECEB'] : ['#B54708', '#FEF0C7'], g: gname, w: when, t: p.name, d: `Passou de ${lineTxt(ln)} ${MKN[b].n.toLowerCase()} no 4º quarto em ${h} dos últimos ${v.length}. Confira a linha ao vivo da casa.` });
      }
    }
  }
  if (location.hash !== '#/aovivo') return;
  let html = `<div class="top"><h1 style="font-size:22px;font-weight:700">Ao vivo</h1><span class="pill" style="background:#FEECEB;color:#B42318"><span class="live-dot"></span>${live.length} ${live.length === 1 ? 'jogo' : 'jogos'} agora</span></div>`;
  html += `<div class="scroll">${(sb.events || []).map((e) => { const c = e.competitions[0].competitors; const a = c.find((x) => x.homeAway === 'away'), h = c.find((x) => x.homeAway === 'home'); return `<div class="game card" style="flex-basis:200px"><span class="tm"><img class="logo" src="${esc(a.team.logo)}" alt="">${esc(a.team.abbreviation)}</span><span class="mid">${e.status.type.state === 'pre' ? 'Hoje' : esc(e.status.type.shortDetail)}<b class="num">${e.status.type.state === 'pre' ? hora(e.date) : `${a.score}–${h.score}`}</b></span><span class="tm"><img class="logo" src="${esc(h.team.logo)}" alt="">${esc(h.team.abbreviation)}</span></div>`; }).join('')}</div>`;
  html += `<h2 class="sec">Sinais agora <small>atualiza a cada 1 min</small></h2><div class="list">${sigs.slice(0, 20).map((x) => `<div class="card sig rise"><div class="row" style="justify-content:space-between"><span class="k" style="color:${x.c[0]};background:${x.c[1]}">${esc(x.k)}</span><span class="muted" style="font-size:12px">${esc(x.g)} · ${esc(x.w)}</span></div><b style="font-size:15px">${esc(x.t)}</b><span style="font-size:12.5px;color:var(--ink2)">${esc(x.d)}</span></div>`).join('') || `<p class="empty">${live.length ? 'Nenhum sinal forte neste momento.' : 'Nenhum jogo rolando agora. Os sinais aparecem aqui durante os jogos.'}</p>`}</div><div style="height:24px"></div>`;
  $app.innerHTML = html;
}

// ---------- análise (folha que sobe) ----------
function openAnalise(pid, mk) {
  const p = P.find((x) => x.id === pid); if (!p) return; const L = p.lines[mk]; const a = analyze(p, mk); const m = matchup(p, mk); const opp = a.opp;
  const st = mk.startsWith('reb') ? 'reb' : mk.startsWith('ast') ? 'ast' : 'pts'; const grp = posGroup(p.pos); const dd = opp && D.defense[opp.id];
  const nota = Math.round(Math.min(10, rate(a.l10) * 6 + (m ? m.nota * 0.3 : 1.5) + (a.vs.n ? rate(a.vs) : 0.5)));
  const txt = `Bateu em ${a.l10.h} dos últimos ${a.l10.n}${a.vs.n ? ` e em ${a.vs.h} de ${a.vs.n} contra o ${opp.abbr}` : ''}. Média de ${br(a.avg)} nos últimos 10, ${a.avg >= a.line ? br(a.avg - a.line) + ' acima' : br(a.line - a.avg) + ' abaixo'} da linha.${m ? ` O ${opp.abbr} é o ${m.rank}º que mais cede ${MKN[st].n.toLowerCase()} a ${{ G: 'armadores', F: 'alas', C: 'pivôs' }[grp]}.` : ''}`;
  const sh = document.getElementById('sheet'); const bg = document.getElementById('sheet-bg');
  sh.innerHTML = `<span class="grab"></span><h2 style="margin:0 0 12px;text-align:center;font-size:15px">Análise da linha</h2>
    <div class="row" style="gap:10px;background:#F6F7F9;border-radius:14px;padding:10px 12px">${avatar(p)}<div style="flex:1"><b style="font-size:14px">${esc(p.name)}</b><div class="num" style="font-size:12.5px;color:var(--ink2)">Mais ${lineTxt(a.line)} ${MKN[mk].n}</div></div><div style="text-align:right"><div class="num" style="font-size:17px;font-weight:700">${odd(L?.over)}</div>${L ? srcTag(L) : ''}</div></div>
    <div style="margin-top:12px;border:1px solid #CFEBD9;background:#F3FBF6;border-radius:14px;padding:11px 12px"><b style="font-size:12px;color:var(--green-d)">Resumo Olheiro · nota ${nota}/10</b><p style="margin:5px 0 0;font-size:12.5px;line-height:1.45">${esc(txt)}</p></div>
    ${dd ? `<h3 style="font-size:13px;margin:14px 0 8px">Defesa do ${esc(opp.abbr)} contra ${{ G: 'armadores', F: 'alas', C: 'pivôs' }[grp]}</h3><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">${['pts', 'reb', 'ast'].map((k) => { const r = dd.rank?.[grp]?.[k]; const weak = r >= 21; return `<div style="background:${weak ? '#E8F7EE' : '#F6F7F9'};border-radius:11px;padding:8px 10px"><div style="font-size:10.5px;color:${weak ? 'var(--green-d)' : 'var(--mut)'}">${MKN[k].n}</div><div class="num" style="font-size:15px;font-weight:700">${br(dd.avg?.[grp]?.[k])} <small class="muted" style="font-size:10px;font-weight:600">${r ? 31 - r + 'º' : ''}</small></div></div>`; }).join('')}</div><p class="muted" style="font-size:10.5px;margin:6px 0 0">Média cedida por jogo. Verde = defesa fraca (bom para o over).</p>` : ''}
    <h3 style="font-size:13px;margin:14px 0 6px">Últimos jogos</h3><div class="card" style="overflow:hidden">${p.log.slice(0, 6).map((r) => { const v = val(r, mk); return `<div class="row num" style="height:32px;padding:0 10px;border-bottom:1px solid var(--line2);font-size:12px"><span class="muted" style="width:44px">${dataBR(r[0])}</span><span class="muted" style="width:20px">${r[2] ? 'vs' : '@'}</span>${logo(team(r[1]), 'sm')}<b style="flex:1;margin-left:6px">${esc(team(r[1]).abbr)}</b><b style="color:${v > a.line ? 'var(--green-d)' : 'var(--red)'}">${v}</b></div>`; }).join('')}</div>
    ${p.inj ? `<p style="margin:12px 0 0;background:#FFF8EB;border-radius:12px;padding:9px 12px;font-size:11.5px;color:#5C3A00">Lesão: ${esc(injPT(p.inj.status))}${p.inj.type ? ' · ' + esc(p.inj.type) : ''}</p>` : ''}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:14px"><a class="btn soft wide" href="#/jogador/${p.id}/${mk}">Ver perfil</a><button class="btn dark wide" data-add="${p.id}|${mk}">+ Múltipla</button><button class="btn wide" data-share="${p.id}|${mk}">Compartilhar</button><button class="btn wide" data-close="1">Fechar</button></div>`;
  sh.hidden = false; bg.hidden = false;
}
function closeSheet() { document.getElementById('sheet').hidden = true; document.getElementById('sheet-bg').hidden = true; }

function toast(msg) { const t = document.createElement('div'); t.textContent = msg; t.style.cssText = 'position:fixed;left:50%;bottom:calc(90px + env(safe-area-inset-bottom));transform:translateX(-50%);background:#101828;color:#fff;padding:10px 16px;border-radius:999px;font-size:13px;z-index:40'; document.body.appendChild(t); setTimeout(() => t.remove(), 1800); }

// ---------- roteador ----------
function render() {
  clearInterval(liveTimer);
  const h = location.hash.replace(/^#\/?/, '').split('/');
  const tab = { '': 'inicio', tendencias: 'tendencias', aovivo: 'aovivo', ligas: 'ligas' }[h[0]] || (h[0] === 'jogo' || h[0] === 'jogador' ? 'tendencias' : 'inicio');
  document.querySelectorAll('#tabbar a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  if (h[0] === 'aovivo') { scrAoVivo(); liveTimer = setInterval(scrAoVivo, 60000); return; }
  const html = h[0] === 'jogo' ? scrJogo(h[1]) : h[0] === 'jogador' ? scrJogador(h[1], h[2]) : h[0] === 'tendencias' ? scrTendencias(h[1]) : h[0] === 'multiplas' ? scrMultiplas() : h[0] === 'lesoes' ? scrLesoes() : h[0] === 'defesa' ? scrDefesa() : h[0] === 'ligas' ? scrLigas() : scrInicio();
  $app.innerHTML = html;
  const c = cart.get();
  if (c.length && h[0] !== 'multiplas') $app.insertAdjacentHTML('beforeend', `<a class="cart" href="#/multiplas" onclick="window.__olheiroCart()"><span class="n">${c.length}</span><span style="flex:1"><b style="font-size:12.5px;display:block">Sua múltipla</b><span style="font-size:11px;color:#D0D5DD">${c.length} ${c.length === 1 ? 'seleção' : 'seleções'}</span></span></a><div style="height:64px"></div>`);
}
window.__olheiroCart = () => { S.mult = { tab: 4 }; };

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-set],[data-step],[data-add],[data-addmulti],[data-analise],[data-close],[data-clear],[data-share]'); if (!t) return;
  e.preventDefault();
  if (t.dataset.set) { const [scr, key] = t.dataset.set.split('.'); S[scr] = S[scr] || {}; S[scr][key] = Number(t.dataset.v); if (scr.startsWith('pl') && key === 'mk') S[scr].line = null; const y = scrollY; render(); scrollTo(0, y); return; }
  if (t.dataset.step) { const [pid, d] = t.dataset.step.split('|'); const st = S['pl' + pid]; st.line = Math.max(0.5, st.line + Number(d)); const y = scrollY; render(); scrollTo(0, y); return; }
  if (t.dataset.add) { const [pid, mk, ln] = t.dataset.add.split('|'); cart.add(pid, mk, ln ? Number(ln) : null); toast('Adicionada à sua múltipla'); closeSheet(); const y = scrollY; render(); scrollTo(0, y); return; }
  if (t.dataset.addmulti) { cart.clear(); t.dataset.addmulti.split(',').forEach((x) => { const [pid, mk] = x.split('|'); cart.add(pid, mk, null); }); S.mult = { tab: 4 }; location.hash = '#/multiplas'; render(); return; }
  if (t.dataset.clear) { cart.clear(); render(); return; }
  if (t.dataset.analise) { const [pid, mk] = t.dataset.analise.split('|'); openAnalise(pid, mk); return; }
  if (t.dataset.share) { const [pid, mk] = t.dataset.share.split('|'); const p = P.find((x) => x.id === pid); const a = analyze(p, mk); const msg = `${p.name} · Mais ${lineTxt(a.line)} ${MKN[mk].n} · bateu ${frac(a.l10)} (Olheiro)`; if (navigator.share) navigator.share({ text: msg }).catch(() => {}); else { navigator.clipboard?.writeText(msg); toast('Copiado'); } return; }
  if (t.dataset.close) closeSheet();
});
document.getElementById('sheet-bg').addEventListener('click', closeSheet);
document.addEventListener('input', (e) => { if (e.target.id === 'busca') { S.busca = e.target.value; const pos = e.target.selectionStart; render(); const i = document.getElementById('busca'); i.focus(); i.setSelectionRange(pos, pos); } });
window.addEventListener('hashchange', () => { closeSheet(); render(); scrollTo(0, 0); });

async function boot() {
  try {
    D = await (await fetch('data/nba.json?t=' + Date.now(), { cache: 'no-store' })).json();
    P = Object.values(D.players);
  } catch (err) {
    $app.innerHTML = '<p class="empty">Não consegui carregar os dados agora. Tente de novo em instantes.</p>';
  }
  if (D) render();
  setTimeout(() => document.getElementById('splash').classList.add('gone'), 500);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();
})();
