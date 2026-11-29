# La Gazette du Paddock

**An F1 race strategy analyser, styled as an old newspaper.**

Pick any Formula 1 race since 2023 and La Gazette shows every driver's tyre strategy, how many places each one gained or lost, and which strategy won the day.

- **Demo video (≤ 2 min):** https://youtu.be/QJk9uADFmcM
- **Live site:** https://www.builtbykoffi.tech
- **Repository:** https://github.com/David-Harold/la-gazette-du-paddock

No API keys or logins are required.

---

## Purpose

Race results say who won, not why. Tyre strategy (which compounds a driver used, for how long, and when they stopped) often decides a race. La Gazette puts that information on one page, so a fan can see in seconds which strategy worked best in any race.

## Features

- **Season and Grand Prix selectors** for every season from 2023 onward. Upcoming races and races without strategy data are labelled.
- **Strategy timeline:** one bar per driver. Each stint's width is its share of the race distance, it's coloured by compound, and a black mark shows each pit stop. Hover over a bar for exact laps.
- **Strategy table:** driver, team, tyres used, stops, first-stint length, grid, finish, and places gained (grid − finish).
- **Sorting:** click any column heading. Click again to reverse.
- **Filtering and search:** search by driver name, filter by team and by number of stops.
- **Strategy verdict:** for each number of stops, the average places gained and the best and worst driver, plus one sentence naming the strategy that won the day.
- **Error handling:** clear "race-radio" messages for timeouts (10 s), rate limits (HTTP 429), damaged data, failed requests, races without data, and searches that match nobody.
- **Caching:** every response is saved in `sessionStorage`, so a race you have already opened loads instantly, with no new API calls.
- **Security:** all API data is inserted with `textContent`, never `innerHTML`, which prevents XSS.
- **Responsive layout** for small screens.

## Project structure

```
index.html        page structure
css/styles.css    newspaper styling
js/main.js        data fetching, logic and rendering
```

## Run it locally

Static HTML, CSS and JavaScript, with no build step and no dependencies.

```bash
git clone https://github.com/David-Harold/la-gazette-du-paddock.git
cd la-gazette-du-paddock
python3 -m http.server 8000
```

Open http://localhost:8000.

The script loads as an ES module, so it must be served over HTTP. Opening `index.html` by double-clicking it will not work.

## How it works

1. **Jolpica** provides the season's races (`/{year}.json`) and each race's results (`/{year}/{round}/results.json`).
2. **OpenF1** provides the year's race sessions (`/sessions?year=…&session_name=Race`). The two APIs share no race ID, so each Jolpica race is matched to its OpenF1 `session_key` **by date**, allowing one day either way for night races such as Las Vegas, which fall on the next day in UTC.
3. When a race is chosen, four requests run at once with `Promise.all`: OpenF1 `drivers`, `stints` and `pit`, and Jolpica `results`.
4. The data is joined on the **car number** (OpenF1 `driver_number` = Jolpica `number`) into one row per driver.
5. Every request goes through one function, `getJSON()`, which checks the cache, applies the 10-second timeout with `AbortController`, checks the status code, parses the JSON safely, and saves the result.
6. Each load takes a request number. If the user changes race before the data arrives, the outdated answer is discarded, so a slow response can never overwrite a newer one.

**Two edge cases:**
- A **pit-lane start** has grid 0 in Jolpica, so it counts as starting last when places gained are calculated.
- **Non-finishers** (DNF, DSQ, DNS, NC) are identified from Jolpica's `positionText` and left out of the verdict's averages.

## Deployment

The app runs on two web servers behind a load balancer:

| Server | Role | IP | Software |
|---|---|---|---|
| 7328-web-01 | web server | 13.43.215.46 | Nginx |
| 7328-web-02 | web server | 13.135.161.43 | Nginx |
| 7328-lb-01 | load balancer | 18.169.183.10 | HAProxy (round-robin, HTTPS) |

The domain **www.builtbykoffi.tech** points to Lb-01. HAProxy terminates HTTPS with a Let's Encrypt certificate, redirects plain HTTP to HTTPS, and shares requests between the two web servers.

### Web-01 and Web-02 (same steps on each)

```bash
sudo apt update && sudo apt install -y git
sudo git clone https://github.com/David-Harold/la-gazette-du-paddock.git /var/www/la-gazette-du-paddock
```

`/etc/nginx/sites-available/gazette`:

```nginx
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    root /var/www/la-gazette-du-paddock;
    index index.html;
    add_header X-Served-By $hostname always;
    location / {
        try_files $uri $uri/ =404;
    }
}
```

```bash
sudo cp /etc/nginx/sites-available/default ~/default.backup   # keep the old site
sudo rm -f /etc/nginx/sites-enabled/default
sudo ln -sf /etc/nginx/sites-available/gazette /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
curl -sI http://localhost | grep -i x-served-by   # X-Served-By: 7328-web-01 (or 7328-web-02)
```

To update a server later: `cd /var/www/la-gazette-du-paddock && sudo git pull`.

### Lb-01 (HAProxy)

Relevant part of `/etc/haproxy/haproxy.cfg`:

```haproxy
frontend www-http
    bind *:80
    acl letsencrypt-acl path_beg /.well-known/acme-challenge/
    http-request redirect scheme https code 301 unless letsencrypt-acl
    use_backend letsencrypt-backend if letsencrypt-acl

frontend www-https
    bind *:443 ssl crt /etc/haproxy/certs/www.builtbykoffi.tech.pem
    http-request set-header X-Forwarded-Proto https
    default_backend www-backend

backend www-backend
    balance roundrobin
    server 7328-web-01 13.43.215.46:80 check
    server 7328-web-02 13.135.161.43:80 check
```

`check` makes HAProxy health-check each server and stop sending traffic to one that goes down.

### Load-balancer test

```bash
for i in $(seq 1 6); do curl -sI https://www.builtbykoffi.tech | grep -i x-served-by; done
```

```
x-served-by: 7328-web-02
x-served-by: 7328-web-01
x-served-by: 7328-web-02
x-served-by: 7328-web-01
x-served-by: 7328-web-02
x-served-by: 7328-web-01
```

Requests alternate between the two servers (round-robin).

### Local rehearsal

Before deploying, I rehearsed the same setup in the course's Docker lab (web-01, web-02 and lb-01 containers, with Nginx as the load balancer). Two of the challenges below come from that rehearsal.

## Challenges

- **Two APIs with no shared race ID.** Jolpica identifies races by season and round, OpenF1 by `session_key`. I matched them by date, then found that night races cross midnight in UTC, so the match allows one day either way.
- **Text versus numbers.** Jolpica returns numbers as text (`"1"`), while OpenF1 returns real numbers. One bug made every race show "Red flag": the dropdown value was converted to a number, so `"1" === 1` never matched. Values are now compared in the type each API uses.
- **Duplicate default server (lab rehearsal).** An earlier lab configuration was still enabled, and Nginx refused to start with two `default_server` blocks on port 80. I moved the old file out of `sites-enabled`.
- **The Nginx load balancer always chose web-01 (lab rehearsal).** The configuration was correct, but every request went to web-01. Each Nginx worker process kept its own round-robin counter, and every new connection reached a worker whose counter pointed at web-01 first. Adding `zone gazette_backend 64k;` gives the workers a shared counter, and the servers now alternate.
- **Plain HTTP returned no response header.** On the real load balancer, `curl http://localhost` showed no `X-Served-By`, because HAProxy redirects every HTTP request to HTTPS. Testing over `https://` showed the round-robin working.
- **OpenF1 is unavailable during live F1 sessions.** OpenF1's free tier covers historical data only. From 30 minutes before a session until 30 minutes after it ends, requests return `401 Unauthorized` without CORS headers, so the browser reports a CORS error and the app shows "Pit wall, we have a problem". Outside those windows the app works normally.
- **Port conflict (lab rehearsal).** web-01 failed to start because an old local Python server was using port 8080 on the host. Stopping it freed the port.

## Limitations

- Strategy data exists only for races OpenF1 covers (2023 onward), and not for upcoming races.
- If two drivers start from the pit lane, both count as starting last, so places gained is an approximation for them.
- The number of stops is counted as tyre stints minus one, so drive-through penalties are not counted as stops.

## APIs and credits

- [Jolpica F1 API](https://github.com/jolpica/jolpica-f1): the open successor to the Ergast API, for seasons, races and results.
- [OpenF1](https://openf1.org): free historical data for drivers, tyre stints and pit stops.
- Fonts from Google Fonts: [UnifrakturMaguntia](https://fonts.google.com/specimen/UnifrakturMaguntia), [Playfair Display](https://fonts.google.com/specimen/Playfair+Display), [Libre Baskerville](https://fonts.google.com/specimen/Libre+Baskerville), [Special Elite](https://fonts.google.com/specimen/Special+Elite).

An unofficial fan project, not affiliated with Formula 1.

## Author

David-Harold Koffi-Essiben ([@builtbykoffi](https://github.com/David-Harold))
