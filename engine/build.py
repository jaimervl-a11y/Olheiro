"""Motor de dados do Olheiro (NBA).

Puxa da ESPN os jogos do dia, os jogos já disputados na temporada (com
estatísticas por quarto, tiradas do jogada a jogada), elencos e lesões.
Se a variável ODDS_API_KEY existir, puxa também as linhas e odds dos
jogadores na The Odds API. Sem ela, usa linhas estimadas.

Saída: docs/data/nba.json, lido pelo app.
Só usa a biblioteca padrão do Python.
"""

import json
import os
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "engine", "cache", "games")
OUT = os.path.join(ROOT, "docs", "data", "nba.json")
ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba"
ODDS = "https://api.the-odds-api.com/v4/sports/basketball_nba"
BRT = timezone(timedelta(hours=-3))
SEASON_START = datetime(2026, 10, 20, tzinfo=BRT)  # início aproximado da temporada 2026-27
N_GAMES = 20  # jogos guardados por jogador
ODDS_HOURS_BRT = {13, 17, 19, 21}  # horários (Brasília) em que buscamos odds novas
# linhas estimadas muito baixas não interessam (ex.: 0,5 assistência)
MIN_LINE = {"pts": 7.5, "reb": 2.5, "ast": 1.5, "pra": 12.5, "pts_q1": 2.5, "reb_q1": 1.5, "ast_q1": 0.5}

ODDS_MARKETS = {
    "player_points": "pts",
    "player_rebounds": "reb",
    "player_assists": "ast",
    "player_points_rebounds_assists": "pra",
    "player_points_q1": "pts_q1",
    "player_rebounds_q1": "reb_q1",
    "player_assists_q1": "ast_q1",
}


def get(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "olheiro/1.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 404, 422):
                raise
            time.sleep(1.5 * (i + 1))
        except Exception:
            time.sleep(1.5 * (i + 1))
    raise RuntimeError("falhou: " + url)


def norm(name):
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\b(jr|sr|ii|iii|iv)\b\.?", "", s)
    return re.sub(r"[^a-z]", "", s)


# ---------- jogos já disputados (com quartos) ----------

def parse_game(eid):
    """Resume um jogo encerrado: totais e quartos de cada jogador."""
    d = get(f"{ESPN}/summary?event={eid}")
    comp = d["header"]["competitions"][0]
    if comp["status"]["type"]["state"] != "post":
        return None
    teams = {c["team"]["id"]: c["homeAway"] for c in comp["competitors"]}
    players = {}
    for side in d["boxscore"].get("players", []):
        tid = side["team"]["id"]
        st = side["statistics"][0]
        lab = st["labels"]
        for a in st["athletes"]:
            if not a.get("stats"):
                continue
            s = dict(zip(lab, a["stats"]))
            try:
                mins = int(s.get("MIN", "0") or 0)
            except ValueError:
                mins = 0
            if mins <= 0:
                continue
            ath = a["athlete"]
            players[ath["id"]] = {
                "t": tid,
                "pos": (ath.get("position") or {}).get("abbreviation", ""),
                "min": mins,
                "pts": int(s.get("PTS", 0)),
                "reb": int(s.get("REB", 0)),
                "ast": int(s.get("AST", 0)),
                "q": [[0, 0, 0] for _ in range(4)],
                "st": 1 if a.get("starter") else 0,
            }
    for p in d.get("plays", []):
        per = p["period"]["number"]
        if per > 4:
            continue
        parts = [x["athlete"]["id"] for x in p.get("participants", [])]
        if not parts:
            continue
        txt = p.get("text", "")
        typ = p["type"]["text"]
        if p.get("scoringPlay") and p.get("scoreValue"):
            if parts[0] in players:
                players[parts[0]]["q"][per - 1][0] += p["scoreValue"]
            if "assist" in txt and len(parts) > 1 and parts[1] in players:
                players[parts[1]]["q"][per - 1][2] += 1
        elif "Rebound" in typ and parts[0] in players:
            players[parts[0]]["q"][per - 1][1] += 1
    return {
        "id": eid,
        "date": comp["date"][:10],
        "teams": teams,
        "players": players,
    }


def season_event_ids(today):
    ids = []
    day = SEASON_START
    while day.date() < today.date():
        sb = get(f"{ESPN}/scoreboard?dates={day:%Y%m%d}")
        for e in sb.get("events", []):
            if e["status"]["type"]["state"] == "post":
                ids.append(e["id"])
        day += timedelta(days=1)
    return ids


def load_games(ids):
    os.makedirs(CACHE, exist_ok=True)
    games = {}
    todo = []
    for eid in ids:
        f = os.path.join(CACHE, eid + ".json")
        if os.path.exists(f):
            with open(f) as fh:
                games[eid] = json.load(fh)
        else:
            todo.append(eid)
    print(f"jogos em cache: {len(games)}, novos: {len(todo)}")

    def work(eid):
        try:
            return eid, parse_game(eid)
        except Exception as e:  # um jogo com erro não derruba o resto
            print("erro no jogo", eid, e)
            return eid, None

    with ThreadPoolExecutor(8) as ex:
        for eid, g in ex.map(work, todo):
            if g:
                games[eid] = g
                with open(os.path.join(CACHE, eid + ".json"), "w") as fh:
                    json.dump(g, fh, separators=(",", ":"))
    return games


# ---------- odds ----------

def fetch_odds(key, games_today):
    """Linhas principais de cada jogador, por mercado, na The Odds API."""
    out = {}
    try:
        events = get(f"{ODDS}/events?apiKey={key}")
    except Exception as e:
        print("odds: não consegui listar eventos:", e)
        return out, None
    remaining = None
    by_teams = {}
    for ev in events:
        by_teams[(norm(ev["home_team"]), norm(ev["away_team"]))] = ev["id"]
    for g in games_today:
        k = (norm(g["home"]["name"]), norm(g["away"]["name"]))
        oid = by_teams.get(k)
        if not oid:
            continue
        q = urllib.parse.urlencode({
            "apiKey": key, "regions": "us", "oddsFormat": "decimal",
            "markets": ",".join(ODDS_MARKETS),
        })
        url = f"{ODDS}/events/{oid}/odds?{q}"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "olheiro/1.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                remaining = r.headers.get("x-requests-remaining", remaining)
                data = json.load(r)
        except Exception as e:
            print("odds: erro no jogo", g["id"], e)
            continue
        acc = {}  # (jogador, mercado, linha) -> {"o": [odds], "u": [odds], "books": n}
        for bm in data.get("bookmakers", []):
            for m in bm.get("markets", []):
                mk = ODDS_MARKETS.get(m["key"])
                if not mk:
                    continue
                for o in m.get("outcomes", []):
                    if o.get("point") is None:
                        continue
                    k2 = (norm(o.get("description", "")), mk, o["point"])
                    a = acc.setdefault(k2, {"o": [], "u": [], "books": set()})
                    a["books"].add(bm["key"])
                    (a["o"] if o["name"] == "Over" else a["u"]).append(o["price"])
        # a linha principal é a que mais casas oferecem
        best = {}
        for (pl, mk, pt), a in acc.items():
            score = len(a["books"])
            cur = best.get((pl, mk))
            if not cur or score > cur[0]:
                best[(pl, mk)] = (score, pt, a)
        for (pl, mk), (score, pt, a) in best.items():
            avg = lambda xs: round(sum(xs) / len(xs), 2) if xs else None
            out.setdefault(pl, {})[mk] = {"line": pt, "over": avg(a["o"]), "under": avg(a["u"]), "books": score}
    return out, remaining


# ---------- montagem ----------

def est_line(vals):
    """Linha estimada: mediana dos últimos 10, terminada em .5."""
    v = sorted(vals[:10])
    if not v:
        return None
    med = v[len(v) // 2] if len(v) % 2 else (v[len(v) // 2 - 1] + v[len(v) // 2]) / 2
    line = med - 0.5 if med == int(med) else med
    return line if line >= 0.5 else None


def team_info(c):
    t = c["team"]
    rec = ""
    for r in c.get("records", []) or []:
        if r.get("type") in ("total", None) or r.get("name") == "overall":
            rec = r.get("summary", "")
            break
    return {
        "id": t["id"],
        "abbr": t["abbreviation"],
        "name": t["displayName"],
        "short": t.get("shortDisplayName", t.get("name", "")),
        "color": "#" + (t.get("color") or "333333"),
        "alt": "#" + (t.get("alternateColor") or "999999"),
        "logo": t.get("logo") or f"https://a.espncdn.com/i/teamlogos/nba/500/{t['abbreviation'].lower()}.png",
        "record": rec,
        "score": c.get("score"),
    }


def main():
    now = datetime.now(BRT)
    # Jogos "de hoje": até 6h da manhã ainda vale a rodada da noite anterior.
    day = now - timedelta(hours=6)
    sb = get(f"{ESPN}/scoreboard?dates={day:%Y%m%d}")
    games_today = []
    for e in sb.get("events", []):
        comp = e["competitions"][0]
        cs = {c["homeAway"]: c for c in comp["competitors"]}
        odds = (comp.get("odds") or [{}])[0]
        games_today.append({
            "id": e["id"],
            "date": e["date"],
            "state": e["status"]["type"]["state"],
            "status": e["status"]["type"].get("shortDetail", ""),
            "home": team_info(cs["home"]),
            "away": team_info(cs["away"]),
            "spread": odds.get("details"),
            "total": odds.get("overUnder"),
            "venue": (comp.get("venue") or {}).get("fullName", ""),
        })
    print(f"{len(games_today)} jogos em {day:%d/%m}")

    ids = season_event_ids(day)
    games = load_games(ids)
    ordered = sorted(games.values(), key=lambda g: g["date"], reverse=True)

    # histórico de cada jogador (mais recente primeiro)
    hist = {}
    team_games = {}
    for g in ordered:
        for tid in g["teams"]:
            team_games.setdefault(tid, []).append(g)
        tids = list(g["teams"])
        opp_of = {tids[0]: tids[1], tids[1]: tids[0]} if len(tids) == 2 else {}
        for pid, p in g["players"].items():
            opp = opp_of.get(p["t"])
            hist.setdefault(pid, []).append({
                "g": g["id"], "d": g["date"], "opp": opp,
                "home": 1 if g["teams"].get(p["t"]) == "home" else 0,
                "min": p["min"], "pts": p["pts"], "reb": p["reb"], "ast": p["ast"],
                "q": p["q"], "st": p.get("st", 0),
            })

    # defesa por posição (o que cada time cede, por jogo, a G / F / C)
    def pgroup(pos):
        pos = (pos or "").upper()
        if pos in ("C", "FC"):
            return "C"
        if pos in ("PG", "SG", "G", "GF"):
            return "G"
        return "F"

    allowed = {}
    for g in ordered:
        tids = list(g["teams"])
        for pid, p in g["players"].items():
            opp = tids[1] if p["t"] == tids[0] else tids[0]
            grp = pgroup(p["pos"])
            a = allowed.setdefault(opp, {}).setdefault(grp, {"pts": 0, "reb": 0, "ast": 0, "games": set()})
            a["pts"] += p["pts"]; a["reb"] += p["reb"]; a["ast"] += p["ast"]; a["games"].add(g["id"])
    defense = {}
    for tid, grps in allowed.items():
        defense[tid] = {}
        for grp, a in grps.items():
            n = max(1, len(a["games"]))
            defense[tid][grp] = {k: round(a[k] / n, 1) for k in ("pts", "reb", "ast")}
    # ranking: 30º = quem mais cede
    ranks = {}
    for grp in ("G", "F", "C"):
        for stat in ("pts", "reb", "ast"):
            order = sorted([t for t in defense if grp in defense[t]], key=lambda t: defense[t][grp][stat])
            for i, t in enumerate(order):
                ranks.setdefault(t, {}).setdefault(grp, {})[stat] = i + 1

    # odds
    # Odds custam créditos: só buscamos em alguns horários (ou quando forçado);
    # nos outros, reaproveitamos as últimas odds do mesmo dia.
    key = os.environ.get("ODDS_API_KEY", "").strip()
    odds_file = os.path.join(ROOT, "engine", "cache", "odds.json")
    odds, remaining = ({}, None)
    cached = {}
    if os.path.exists(odds_file):
        with open(odds_file) as fh:
            cached = json.load(fh)
    force = os.environ.get("FORCE_ODDS") == "1"
    due = now.hour in ODDS_HOURS_BRT or force or cached.get("day") != f"{day:%Y-%m-%d}"
    if key and due:
        odds, remaining = fetch_odds(key, games_today)
        print(f"odds de {len(odds)} jogadores; créditos restantes: {remaining}")
        if odds:
            with open(odds_file, "w") as fh:
                json.dump({"day": f"{day:%Y-%m-%d}", "at": now.isoformat(timespec="minutes"),
                           "remaining": remaining, "odds": odds}, fh, separators=(",", ":"))
    if not odds and cached.get("day") == f"{day:%Y-%m-%d}":
        odds, remaining = cached.get("odds", {}), cached.get("remaining")
        print("odds: usando as do cache de", cached.get("at"))

    # elencos, fotos e lesões dos times de hoje
    teams_today = {}
    for g in games_today:
        for side in ("home", "away"):
            teams_today[g[side]["id"]] = g[side]

    def roster(tid):
        try:
            return tid, get(f"{ESPN}/teams/{tid}/roster")
        except Exception:
            return tid, {"athletes": []}

    with ThreadPoolExecutor(8) as ex:
        rosters = dict(ex.map(roster, list(teams_today)))

    def summary(g):
        try:
            return g["id"], get(f"{ESPN}/summary?event={g['id']}")
        except Exception:
            return g["id"], {}

    with ThreadPoolExecutor(8) as ex:
        summaries = dict(ex.map(summary, games_today))

    injuries = {}
    for gid, s in summaries.items():
        for t in s.get("injuries", []) or []:
            for inj in t.get("injuries", []):
                a = inj.get("athlete", {})
                det = inj.get("details", {}) or {}
                injuries[a.get("id")] = {
                    "status": inj.get("status", ""),
                    "type": det.get("type", ""),
                    "ret": det.get("returnDate", ""),
                }

    players = {}
    for tid, r in rosters.items():
        for a in r.get("athletes", []):
            pid = a["id"]
            h = hist.get(pid, [])
            if len([x for x in h[:10] if x["min"] >= 10]) < 3:
                continue  # quase não joga
            last = h[:N_GAMES]
            nm = norm(a.get("displayName", ""))
            lines = {}
            for mk in ("pts", "reb", "ast", "pra", "pts_q1", "reb_q1", "ast_q1"):
                o = odds.get(nm, {}).get(mk)
                if o:
                    lines[mk] = {"line": o["line"], "over": o["over"], "under": o["under"], "src": "casa"}
                else:
                    if mk == "pra":
                        vals = [x["pts"] + x["reb"] + x["ast"] for x in last]
                    elif mk.endswith("_q1"):
                        i = ("pts", "reb", "ast").index(mk[:3])
                        vals = [x["q"][0][i] for x in last]
                    else:
                        vals = [x[mk] for x in last]
                    ln = est_line(vals)
                    if ln is not None and ln >= MIN_LINE[mk]:
                        lines[mk] = {"line": ln, "over": None, "under": None, "src": "estimada"}
            players[pid] = {
                "id": pid,
                "name": a.get("displayName", ""),
                "short": a.get("shortName", ""),
                "team": tid,
                "pos": (a.get("position") or {}).get("abbreviation", ""),
                "jersey": a.get("jersey", ""),
                "photo": (a.get("headshot") or {}).get("href", ""),
                "inj": injuries.get(pid),
                "lines": lines,
                "log": [[x["d"], x["opp"], x["home"], x["min"], x["pts"], x["reb"], x["ast"], x["q"], x["st"]] for x in last],
            }

    league = {}
    try:
        for t in get(f"{ESPN}/teams")["sports"][0]["leagues"][0]["teams"]:
            t = t["team"]
            league[t["id"]] = {"abbr": t["abbreviation"], "name": t["displayName"],
                               "color": "#" + (t.get("color") or "333333"),
                               "logo": (t.get("logos") or [{}])[0].get("href", "")}
    except Exception as e:
        print("times: erro", e)
    out = {
        "updated": now.isoformat(timespec="minutes"),
        "day": f"{day:%Y-%m-%d}",
        "oddsSource": "The Odds API" if odds else None,
        "oddsRemaining": remaining,
        "games": games_today,
        "players": players,
        "defense": {t: {"avg": defense[t], "rank": ranks.get(t, {})} for t in defense},
        "teams": league,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"ok: {len(players)} jogadores, arquivo {os.path.getsize(OUT) // 1024} KB")


if __name__ == "__main__":
    sys.exit(main())
