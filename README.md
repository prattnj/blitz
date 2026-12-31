# blitz
All the live sports data you could ever need, but never MORE than you could need, in a quick and accessible way.

## Setup

### Development

Needs Node 22.18 or newer.

```
npm install
npm run dev
```

Open http://localhost:5173. The server runs on port 3000 with mock data, and no passcode is needed. Mock games always
include some in progress.

| Command | What it does |
| --- | --- |
| `npm run dev` | Server and frontend with live reload |
| `npm run build` | Builds the frontend into `web/dist` |
| `npm start` | Runs the server, which also serves the built frontend |
| `npm test` | Server tests |
| `npm run typecheck` | Type checks both halves |
| `npm run catalog` | Refreshes the team list from ESPN. Run it when teams move, rebrand or change conference |

### Deployment

1. Set `PORT_BLITZ` as a system environment variable, for both Docker Compose and Caddy.
2. Copy `.env.example` to `.env` and fill it in.
3. Run `docker compose up -d --build`. With `sudo`, add `--preserve-env=PORT_BLITZ`.
4. Add the block in `Caddyfile.example` to your Caddyfile. Installing the PWA requires HTTPS.

| Variable | Purpose |
| --- | --- |
| `PORT_BLITZ` | External port, set on the system rather than in `.env`. The container listens on 3000 internally |
| `BLITZ_ENV` | `prod` for real data. Anything else serves mock data |
| `BLITZ_PASSCODE` | Shared passcode. Required in prod. Changing it signs out every device |
| `API_SPORTS_KEY` | Optional. Without it, ESPN supplies everything |
| `API_SPORTS_DAILY_LIMIT` | Requests per day for each sport on your plan. Defaults to 100 |

Settings and the cache live in a SQLite file in the `blitz-data` volume.

### Where the data comes from

API-Sports is tried first for season game lists and pro standings. ESPN's public endpoints fill in when API-Sports is
out of requests, unreachable, or does not include the season in your plan.

Live scores come from ESPN, because polling them would soon spend the API-Sports quota. API-Sports is the backup when
ESPN is down. ESPN always supplies college standings, polls, team records, box scores, team stats, full team schedules,
rosters, player pages and postseason rounds. Those endpoints are undocumented, so they could change without notice.

The record beside a team in a finished game is its record after that result. Upcoming and live games show the current
record. In the MLB postseason, ESPN gives the final regular season record instead.

College rankings on a game come from the AP poll that was current on the day it was played. Upcoming games use the
latest poll. When ESPN is missing the newest AP poll, the Coaches Poll stands in until it appears.

The server counts API-Sports requests, stops before the daily limit, and slows live polling as the count climbs. The
Settings screen shows today's usage and any seasons your plan refused.

### Which postseason games count as major

These are the defaults in `server/src/major.ts`.

- NFL: every playoff game and the Super Bowl.
- College football: every College Football Playoff game.
- NCAA men's basketball: the Final Four and the championship.
- NBA, NHL and MLB: the whole final series, every winner-take-all game, and any conference final or LCS game that could
  end the series.

## AI Instructions

### Overview
Here is an empty git repo. What I'd like is a web app that displays live sports scores. This will be for 
American sports only, from the following leagues: NFL, MLB, NBA, NHL, NCAA men's basketball, and NCAA football. 
The app will primarily be used on mobile devices, so the design should favor those first, but it'll be a PWA so 
dev work will still be done in a browser and the app will still be accessible on the web. The main layout should 
have these tabs, further known as "screens", on the bottom: scores, standings, schedule, news, and settings. 
Those are described below.

### Screens

#### Scores
This screen should feature tabs on the top to determine league. In addition to all the leagues, a "favorites" 
tab should exist which shows the scores of all favorited teams (see settings). If no teams are favorited, a 
message should display that directs the user to add favorite teams on the settings screen. If college sports are 
selected at the top, a further row of tabs should pop up to further decide a conference, or "all" or "top 25". 
For the actual scores display, it should be in three sections: today (which shows games happening today in 
chronological order), past (which shows games that happened in the last week in reverse chronological order), 
and future (which shows games in the upcoming week in chronological order). The weeks should be inclusive and
rounded to the end of the day (for the future) and beginning of the day (for the past). So if I open the app on
a Sunday, the scores screen should show scores from last Sunday all day and from next Sunday all day.

#### Standings
Similar to the scores screen, tabs at the top of the standings screen determine the league, and for college, 
more tabs that determine the conference ("all" and "top 25" should still be there, simply showing the AP top 25 
rather than proper standings since that wouldn't make sense). Where applicable, further selection should be optional
between conference, division, etc. It might have to change by sport.

#### Schedule
This screen should act as a calendar and display two things: games involving teams you've favorited, and major 
postseason games. This gets a little subjective, but do your best to determine what counts as important enough 
for this. For example, most NBA playoff games won't be important enough but a game 7 is, and the entire series 
of the NBA finals would be big enough. Most NFL playoff games and college football playoff games are important 
enough, but most March Madness games aren't. Games involving favorited teams should always be included.

#### News
For now, I don't want to worry about this. Simply have it display a message that says something like "News 
screen coming soon".

#### Settings
This is where you can set your favorite teams. You should also be able to change things like timezone and minor 
display settings. Include whatever else you feel might be needed here.

### Tech Stack
As mentioned, this will be a PWA. I'd like it built in React with Typescript, and use Tailwind CSS. There will 
need to be a fairly robust backend, I'd like that to also be written in Typescript. Node is the runtime I'd like 
to work with. Persistent data AND caching should be done: a simple sqlite database file will work for this.

### Data Source
Use the API-Sports API. Documentation can be found here: https://api-sports.io/#apis
I plan on not paying for anything, since I will be the only user (for now) of this app. Arrange the app in a way
that makes sure I don't exceed my quota for this API. For development purposes, create mock data that gets called.
To determine whether the server should serve mock data or real data, I'll set an env variable: BLITZ_ENV=prod. If
that variable doesn't exist where the server is running, mock data should be served. Mock data should match the
format of the data from API-Sports.

### Server
The server should essentially be a pass-through for the data coming from API-Sports. It should implement caching.

### Devops
I will host this on my home server, which uses Caddy. It will live in a docker container, which will listen 
externally on a port defined by the env var $PORT_BLITZ. Internally, the server should listen on port 3000 and the
frontend should be served statically. Create the necessary files for docker use.

### Style
Make it look nice, sleek, and modern. Give it a nice icon. Incorporate fun micro-animations (feel free to ask 
for inspiration on what I mean by this). Avoid common AI giveaways, like using emojis (only use real icons from 
FontAwesome, for example) and useless catchphrases. Make the main color a nice electric blue and have it be dark 
mode. The mobile UI will be most important, but the desktop version should look nice as well.

### Miscellaneous
Please ask any questions you have, there will probably be quite a lot.
