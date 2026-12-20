# Mini Gods

A multiplayer browser game for 3–15 players about saving the planet together.
Each player leads one island country. Trade, form secret alliances, build clean
energy and services, and keep Global Warming and Climate Change on target for the
last 3 years, or everyone loses. The full design is in [plan.md](plan.md).

## Play it now (single player)

**https://arnavsrinath116.github.io/Mini_gods/**

The single-player edition runs entirely in your browser: you against four computer
rulers, with nothing to install and no server. Your game is saved in the browser, so
you can close the tab and come back to it. It's built from the same code as the
multiplayer game (`npm run build:solo`) and published with `npm run deploy:solo`.

## Run it (one laptop is the server)

You need Node.js 18 or newer. In this folder:

```bash
npm install
```

```bash
npm start
```

The server prints addresses like this:

```
On this computer:     http://localhost:3000
Other devices (Wi-Fi): http://172.16.150.116:3000
```

1. The host laptop opens `http://localhost:3000`, types a name and clicks **Create a game**.
2. Everyone else, on the **same Wi-Fi**, opens the "Other devices" address, types a name,
   enters the 4-letter code and clicks **Join**.
3. When 3+ players are in, the host clicks **Start game**.
4. Each year, everyone makes their moves and clicks **End my turn**. The year ends when
   everyone is ready. The host can also **Force end year** if someone is stuck.

If a laptop refreshes or loses connection, open the same address and join again with the
**same name and code**. You get your country back.

### If the other laptops can't connect

- **macOS firewall:** if the Mac asks "Allow incoming connections for node?", click Allow.
  Or check System Settings → Network → Firewall.
- **School/university Wi-Fi** often blocks laptops from talking to each other. Use a
  **phone hotspot** instead: connect all 3 laptops to it, restart `npm start` and use the
  new address it prints.
- **Last resort, works from anywhere:** a free Cloudflare tunnel gives you a public link.

  ```bash
  brew install cloudflared
  ```

  ```bash
  cloudflared tunnel --url http://localhost:3000
  ```

  Everyone opens the `https://….trycloudflare.com` link it prints.

## Test it

```bash
npm test
```

This starts the server, connects 3 automated players and plays a full 30-year game.
It checks the lobby, hidden information, trading, quality reveal, secret alliances,
private chat, reconnecting and the end screen.

Other tools:

- `npm run sim`: balance simulator (Monte Carlo of bot strategies)
- `public/map-preview.html`: map generator preview

## Files

| Path | What it does |
|---|---|
| `server/index.js` | Web server, rooms, lobby, reconnecting (Express + Socket.IO) |
| `server/game.js` | Game engine: all rules, the year-end resolution, what each player can see |
| `shared/rules.js` | Every number in the game (prices, upgrades, disasters, policies). Tune here. |
| `shared/mapgen.js` | Random island map generator (same seed gives the same map on every laptop) |
| `public/js/app.js` | Browser client: home, lobby, game screen, end screen |
| `public/js/maprender.js` | Paints the map on a `<canvas>` |
| `test/play-test.js` | Automated 3-player test |
| `sim/simulate.js` | Balance simulator |
| `tools/sprites/` | Renders the island close-up's art from Kenney's kits in Blender, and packs it into `public/img/island/` |

Island art: [Kenney](https://kenney.nl) City Kit (Suburban, Commercial, Industrial) and Nature Kit, CC0. To re-render: unzip the kits into `assets-src/`, then
`Blender -b --factory-startup -P tools/sprites/render.py -- "$PWD/assets-src" "$PWD/tools/sprites/out"` and `python3 tools/sprites/pack.py tools/sprites/out public/img/island`.
