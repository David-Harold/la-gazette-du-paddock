const MSG = {
    pickSeason: ["Radio check.", "Choose a season to load its races."],
    loadingRaces: ["Warming up the tyres...", "Loading the races for this season."],
    pickRace: ["Lights out and away we go.", "Choose a Grand Prix to see every driver's strategy."],
    loadingRace: ["Telemetry incoming...", "Fetching drivers, stints, pit stops and results."],
    timeout: ["We've lost the radio.", "The data service took longer than 10 seconds to answer. Please try again."],
    rateLimit: ["Yellow flag. Slow down.", "Too many requests in a short time. Wait a minute then try again."],
    badData: ["The telemetry is garbled.", "The data came back damaged and couldn't be read. Please try again."],
    redflag: ["Red flag: no strategy data.", "This race has no tyre or pit-stop data, so there's nothing to analyse yet."],
    network: ["Pit wall, we have a problem.", "The data couldn't be loaded. Check your connection and try again"],
    nobody: ["Nobody on the grid.", "No driver matches your search and filters."],
    noVerdict: ["Nobody took the flag.", "No driver was classified, so no strategy can claim the day."],
};

const JOLPICA = "https://api.jolpi.ca/ergast/f1", OPENF1 = "https://api.openf1.org/v1";
const SHORT = { SOFT: "S", MEDIUM: "M", HARD: "H", INTERMEDIATE: "I", WET: "W" };
const OUT = { R: "DNF", D: "DSQ", E: "DSQ", W: "DNS", F: "DNQ", N: "NC"};
const COLUMNS = [["name", "Driver"], ["team", "Team"], ["tyres", "Tyres"], ["stops", "Stops"], ["firstStint", "Stints (laps)"], ["gridSort", "Grid"], ["finishSort", "Finish"], ["gained", "+/-"]]
const $ = (id) => document.getElementById(id);
const PANELS = ["timeline", "table", "verdict"];
const state = { year: null, races: [], sessions: [], rows: [], laps: 1, sortKey: "finishSort", sortDir: 1, req: 0};

function h(tag, className = "", text = "") {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
}

const option = (select, value, text) => {const o = h("option", "", text); o.value = value; select.append(o); };
const num = (v, fallback = null) => (v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : fallback);
const signed = (n) => (n === null ? "-" : n > 0 ? `+${n}` : String(n));
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
function say(id, key, tone = "info") {
    const box = $(id);
    if (!key) return box.replaceChildren();
    box.replaceChildren(h("strong", "", MSG[key][0]), document.createTextNode(" " + MSG[key][1]));
    box.dataset.tone = tone;
}

const showPanels = (show) => {
    $("race-heading").hidden = !show;
    PANELS.forEach((p) => { $(`${p}-panel`).hidden = !show; say(`${p}-status`); });
};

class ApiError extends Error { constructor(key) { super(MSG[key][1]); this.key = key; } }

async function getJSON(url, emptyOn404 = false) {
    try { const hit = sessionStorage.getItem(url); if (hit) return JSON.parse(hit); } catch { /* no cache: fetch */}

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const fail = (err, otherwise) => new ApiError(err.name === "AbortError" ? "timeout" : otherwise);
    
    try {
        const res = await fetch(url, { signal: controller.signal }).catch((err) => { throw fail(err, "network"); });
        if (res.status === 404 && emptyOn404) return [];
        if (res.status === 429) throw new ApiError("rateLimit");
        if (!res.ok) throw new ApiError("network");
        const data = await res.json().catch((err) => { throw fail(err, "badData"); });
        try { sessionStorage.setItem(url, JSON.stringify(data)); } catch {/* storage full*/}
        return data;
    } finally {
        clearTimeout(timer);
    }
}
const list = (data) => { if (!Array.isArray(data)) throw new ApiError("badData"); return data;
};

for (let y = new Date().getFullYear(); y >= 2023; y--) option($("season-select"), y, y);

function resetRaces(text) {
    $("race-select").replaceChildren();
    option($("race-select"), "", text);
    $("race-select").disabled = true;
    showPanels(false);
}

function matchSession(race) {
    const day = (d) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`);
    let best = null, gap = Infinity;
    for (const s of state.sessions) {
        const g = typeof s.date_start === "string" ? Math.abs(day(s.date_start) - day(race.date)) : Infinity;
        if (g < gap) [best, gap] = [s, g]; 
    }
    return gap <= 86400000 ? best : null;
}

async function loadSeason(year) {
    const id = ++state.req;
    state.year = year;
    resetRaces("Loading races...");
    say("picker-status", "loadingRaces");
    try{
        const [raceData, sessions] = await Promise.all([
            getJSON(`${JOLPICA}/${year}.json`),
            getJSON(`${OPENF1}/sessions?year=${year}&session_name=Race`, true),
        ]);
        if (id !== state.req) return;
        state.races = list(raceData?.MRData?.RaceTable?.Races);
        state.sessions = list(sessions);
        resetRaces("Select a Grand Prix");
        const today = new Date().toISOString().slice(0, 10);
        for (const r of state.races) {
            const note = r.date > today ? " (upcoming)" : matchSession(r) ? "" : " (no strategy data)";
            option($("race-select"), r.round, `Round ${r.round}: ${r.raceName}${note}`);
        }
        $("race-select").disabled = false;
        say("picker-status", "pickRace")
    } catch (err) {
        if (id !== state.req) return;
        resetRaces("Couldn't load races");
        say("picker-status", err.key ?? "network", "error");
    }
}

async function loadRace(round) {
    const id = ++state.req;
    const race = state.races.find((r) => r.round === round);
    const session = race && matchSession(race);
    showPanels(false);
    if (!session) return say("picker-status", "redflag", "warn");
    say("picker-status", "loadingRace");
    const key = session.session_key;
    try {
        const [drivers, stints, pits, results] = await Promise.all([
            getJSON(`${OPENF1}/drivers?session_key=${key}`, true),
            getJSON(`${OPENF1}/stints?session_key=${key}`, true),
            getJSON(`${OPENF1}/pit?session_key=${key}`, true),
            getJSON(`${JOLPICA}/${state.year}/${round}/results.json`),
        ]);
        if (id !== state.req) return;
        const res = results?.MRData?.RaceTable?.Races?.[0]?.Results ?? [];
        if (!list(stints).length || !res.length) return say("picker-status", "redflag", "warn");
        buildRows(list(drivers), stints, list(pits), res);
        say("picker-status");
        showRace(race);
    } catch (err) {
        if (id === state.req) say("picker-status", err.key ?? "network", "error");
    }
}

function buildRows(drivers, stints, pits, results) {
    state.laps = Math.max(1, ...results.map((r) => num(r.laps, 0)), ...stints.map((s) => num(s.lap_end, 0)));
    state.rows = results.map((r) => {
        const no = num(r.number), d = drivers.find((x) => x.driver_number === no) ?? {};
        const myStints = stints.filter((s) => s.driver_number === no) .sort((a,b) => num(a.lap_start, 0) - num(b.lap_start, 0)) .map((s) => {
            const start = num(s.lap_start, 1), end = num(s.lap_end, num(r.laps, state.laps));
            return { compound: String(s.compound ?? "UNKNOWN").toUpperCase(), start, end, laps: end - start +1 };
        }).filter((s) => s.laps > 0);

        const grid = num(r.grid, 0), start = grid ||results.length; // grid 0 =pit-lane start, counted from the back
        const classified = /^\d+$/.test(r.positionText ?? ""), finish = num(r.position);
        return {
            name: `${r.Driver?.givenName ?? ""} ${r.Driver?.familyName ?? ""}`.trim() || `Car ${no}`,
            team: r.Constructor?.name ?? d.team_name ?? "Unknown",
            colour: /^[0-9a-f]{6}$/i.test(d.team_colour ?? "") ? `#${d.team_colour}` : "#777",
            stints: myStints, tyres: myStints.map((s) => SHORT[s.compound] ?? "?").join(""),
            pitLaps: pits.filter((p) => p.driver_number === no).map((p) => p.lap_number).sort((a,b) => a - b),
            stops: Math.max(0, myStints.length -1), firstStint: myStints[0]?.laps ?? null,
            grid, gridSort: start, classified, finishSort: classified ? finish : 1000 +(finish ?? 0),
            finishLabel: classified ? String(finish) : OUT[r.positionText] ?? "DNF", status: r.status ?? "",
            gained: classified && finish !== null ? start - finish : null,
        };
    });
    [state.sortKey, state.sortDir] = ["finishSort", 1];
}

function showRace(race) {
    const date = new Date(`${race.date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric"});
    $("race-heading").replaceChildren(h("h2", "", race.raceName),
    h("p", "", `${race.Circuit?.circuitName ?? ""} · ${date} · ${state.laps} laps · ${state.rows.length} starters`));

    const search = h("input", "filter");
    Object.assign(search, { type: "search", id: "search", placeholder: "Search a driver"});
    const team = h("select", "filter"), stops = h("select", "filter");
    team.id = "team-filter"; stops.id = "stops-filter";
    option(team, "", "All teams");
    [...new Set(state.rows.map((r) => r.team))].sort().forEach((t) => option(team, t, t));
    option(stops, "", "Any number of stops");
    [...new Set(state.rows.map((r) => r.stops))].sort((a, b) => a - b).forEach((n) => option(stops, n, plural(n, "stop")));
    [search, team, stops].forEach((f) => f.addEventListener("input", render));
    search.setAttribute("aria-label", "Search a driver");
    team.setAttribute("aria-label", "Filter by team");
    stops.setAttribute("aria-label", "Filter by number of stops");

    const headRow = h("tr");
    for (const [key, label] of COLUMNS) {
        const th = h("th"), button = h("button", "sort", label);
        button.type = "button";
        button.dataset.key = key;
        button.addEventListener("click", () => {
            if (state.sortKey === key) state.sortDir *= -1;
            else [state.sortKey, state.sortDir] = [key, key === "gained" ? -1 : 1];
            render();
        });
        th.scope = "col";
        th.append(button);
        headRow.append(th);
    }

    const table = h("table", "strategy-table"), thead = h("thead"), wrap = h("div", "table-wrap");
    thead.append(headRow);
    table.append(thead, h("tbody"));
    wrap.append(table);
    const filters = h("div", "filters");
    filters.append(search, team, stops);
    $("table-container").replaceChildren(filters, wrap);

    showPanels(true);
    renderVerdict();
    render();
}

function render() {
    const q = $("search").value.trim().toLowerCase(), team = $("team-filter").value, stops = $("stops-filter").value;
    const { sortKey: k, sortDir: dir } = state;
    const rows = state.rows
        .filter((r) => r.name.toLowerCase().includes(q) && (!team || r.team === team) && (!stops || r.stops === Number(stops)))
        .sort((a, b) => {
            if (a[k] === null) return b[k] === null ? 0 : 1;
            if (b[k] === null) return -1;
            const comparison = typeof a[k] === "string"
                ? a[k].localeCompare(b[k])
                : a[k] - b[k];
            return comparison * dir;
        });

    document.querySelectorAll(".strategy-table th").forEach((th) => th.firstChild.dataset.key === k ? th.setAttribute("aria-sort", dir === 1 ? "ascending" : "descending") : th.removeAttribute("aria-sort"));
    ["table", "timeline"].forEach((p) => say(`${p}-status`, rows.length ? null : "nobody", "warn"));
    renderTable(rows);
    renderTimeline(rows);
}

function renderTable(rows) {
    document.querySelector(".strategy-table tbody").replaceChildren(...rows.map((r) => {
        const tr = h("tr"), tyres = h("td", "tyres");
        r.stints.forEach((s) => tyres.append(h("span", `chip compound-${s.compound.toLowerCase()}`, SHORT[s.compound] ?? "?")));
        const finish = h("td", r.classified ? "num" : "num dnf", r.finishLabel);
        finish.title = r.status;
        tr.append(
            h("td", "driver", r.name), 
            h("td", "", r.team), 
            tyres, 
            h("td", "num", r.stops), 
            h("td", "num", r.firstStint ?? "-"),
            h("td", "num", r.grid || "Pit Lane"),
            finish,
            h("td", `num gained ${r.gained > 0 ? "up" : r.gained < 0 ? "down" : ""}`, signed(r.gained))
        );
        tr.firstChild.style.setProperty("--team", r.colour);
        return tr;
    }));
}

function renderTimeline(rows) {
    $("timeline-container").replaceChildren(...rows.map((r) => {
        const row = h("div", "timeline-row"), label = h("span", "timeline-label", r.name), track = h("div", "timeline-track");
        label.style.setProperty("--team", r.colour);
        track.title = r.pitLaps.length ? `Pit lane visits on laps ${r.pitLaps.join(", ")}` : "No pit-lane visits";
        r.stints.forEach((s, i) => {
            const bar = h("div", `stint compound-${s.compound.toLowerCase()}${i ? " after-pit" : ""}`, s.laps >= 6 ? s.laps : "");
            bar.style.width = `${(s.laps / state.laps) * 100}%`;
            bar.title = `${s.compound.toLowerCase()}: laps ${s.start}-${s.end}`;
            track.append(bar);
        });
        if (!r.classified) track.append(h("span", "timeline-out", r.finishLabel));
        row.append(label, track);
        return row;
    }));
}

function renderVerdict() {
    const groups ={};
    state.rows.filter((r) => r.gained !== null).forEach((r) => (groups[r.stops] ??= []).push(r));
    const stats = Object.entries(groups).map(([stops, m]) => {
        m.sort((a, b) => b.gained - a.gained);
        return { stops: Number(stops), m, avg: m.reduce((s, r) => s + r.gained, 0) / m.length };
    });
    if (!stats.length) return say("verdict-status", "noVerdict", "warn"), $("verdict-container").replaceChildren();

    const top = stats.reduce((a, b) => (b.avg > a.avg ? b : a));
    const winner = state.rows.find((r) => r.classified && r.finishSort === 1);
    const lead = h("p", "verdict-lead", `The ${top.stops}-stop strategy won the day: its ${plural(top.m.length, "driver")} ${top.avg >= 0 ? "gained" : "lost only"} ${Math.abs(top.avg).toFixed(1)} places on average` + (winner ? `, while the race itself went to ${winner.name} on a ${winner.stops}-stop.` : "."));
    const cards = h("div", "verdict-cards");
    cards.append(...stats.map((g) => {
        const card = h("div", "verdict-card");
        card.append(h("h3", "", `${g.stops}-stop · ${plural(g.m.length, "driver")}`), h("p", "verdict-avg", (g.avg >= 0 ? "+" : "") + g.avg.toFixed(1)), h("p", "verdict-small", "average places gained"), h("p", "", `Best: ${g.m[0].name} (${signed(g.m[0].gained)})`));
        if (g.m.length > 1) card.append(h("p", "", `Worst: ${g.m.at(-1).name} (${signed(g.m.at(-1).gained)})`));
        return card;
    }));
    $("verdict-container").replaceChildren(lead, cards);
}

say("picker-status", "pickSeason");
$("season-select").addEventListener("change", (e) => {
    if (e.target.value) return loadSeason(Number(e.target.value));
    state.req++;
    resetRaces("Select a Grand Prix");
    say("picker-status", "pickSeason");
});
$("race-select").addEventListener("change", (e) => {
    if (e.target.value) return loadRace(e.target.value);
    state.req++;
    showPanels(false);
    say("picker-status", "pickRace");
});