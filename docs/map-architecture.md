# Map, transition and close-up: how they fit together

This note covers the world map, the cloud transition into your island, the island close-up, its
living city, and the sprite pipeline. Everything here runs in the browser and is cosmetic. None of it
changes game state, and none of it can make two players see different islands.

## The pieces

| Module | What it owns |
|---|---|
| `shared/mapgen.js` | The world: island shapes, owners and label points, from the room's seed. Shared by server and client. **Unchanged.** |
| `public/js/maprender.js` | The painted map behind the home screen. **Unchanged.** |
| `public/js/zoning.js` *(new)* | Lays out one island: districts, roads, building sites, hubs. A pure function of the island's tiles and a seeded RNG. |
| `public/js/island.js` | `IslandView` (the 2:1 close-up) and `WorldView` (top-down world map). Shape, still layer, camera, ambient sea and sky. |
| `public/js/citylife.js` *(new)* | `CityLife`: traffic, people, ships, events, hover and click on the close-up. |
| `public/js/skyswoop.js` *(new)* | `SkySwoop`: the cloud transition's clock and its clouds. Knows nothing about the game. |
| `public/js/app.js` | Owns the views and the page. `openIsland` / `closeIsland` connect the three above through hooks. |
| `tools/sprites/render.py`, `pack.py` | Blender renders of the Kenney kits and the custom pieces, packed into the WebP atlases in `public/img/island/`. |

## Keeping it deterministic

Everything a player sees of an island's *layout* comes from two inputs only: the room's map seed and
the island's id.

1. `generateMap({ seed, players })` gives every client the same `owner` grid, the same bounding boxes
   and the same label points. Nothing here touches it.
2. `IslandView.setShape(map, id)` samples that grid into the close-up's tiles. The step size and window
   come only from the island's bounding box (`NI = 46` tiles across, `ISLE_SEA = 11` tiles of sea).
3. `zoneIsland()` is given `mulberry32(hashSeed(seed + ':' + id + '|isle'))` and the tiles. With the
   same inputs it returns the same districts, roads, building sites and hubs. `test/play-test.js` checks
   this, and checks that every district is joined to the capital by road.

What changes over a game, such as houses, mines, fields, upgrades, smog and litter, comes from the
server's view of your country (`viewState()` in `app.js`). It is drawn over the fixed layout by rules
in `IslandView.plan()`. The server never sees the layout and the layout never feeds back into the rules.

The city layer has its own RNG (`hashSeed(key + '|life')`). Cars, people, ships, cranes and fireworks
are not synchronised between players and don't need to be: they read the state and never write it.

## Isolated close-up

The close-up used to sample the whole world at your island's scale, so you could pan to your
neighbours. It now samples only your island's bounding box plus `ISLE_SEA` tiles of water. In
`setShape` every tile owned by someone else is read as sea (`o = world || o0 === id ? o0 : -1`).

This has three effects:

- **Larger scale.** The grid is about 68 tiles across instead of several hundred, so the island can
  have 46 tiles across with room for towns, and the still layer is cheaper to draw.
- **Clamped camera.** `homeCam()` sets `bounds` to the island's own extent, `maxW` to 1.3× the home
  view, and `minW` to whatever keeps the 4× sprites sharp (`canvas px / 5.2`). You can pan over the
  island and its coast, never out into empty sea.
- **Open sea.** Water fades out within 8 tiles of the coast (`fade` in `renderBase`) into `openSea()`,
  a screen-space gradient with a slow swell and a hazy horizon. The grid's edge never shows.

Neighbours are still one click away through the HUD and drawers. Trade, Crisis, Chat and Chronicle
open over the island, and a neighbour's card sits at the left (`placeCard`). On the world map,
clicking a neighbour works as before.

## The cloud transition

`SkySwoop` keeps the time and draws the clouds. The page supplies the hooks, which move the cameras and
swap the views. The controller fires each hook once, at a fixed time:

```
descend                                           ascend
 0 ms     punch(350)  world camera eases in        0 ms    rise(360)   close-up climbs, eases in
          clouds rush in from the edges                    clouds rush in
 430 ms   cover()     ── full cover ──             430 ms  cover()     ── full cover ──
          world → close-up swap                            close-up hidden, world shown
          iso.beginDescent(): camera at 3× height          (world camera still where it punched in)
 550 ms   drop(0,135) silhouette, hold ~100 ms     560 ms  drop(620)   world camera eases out to
 783 ms   drop(1,135) districts and roads                              where you were before
1016 ms   drop(2,135) playable view + ui()                 clouds part
1250 ms   done                                    1180 ms  done
```

- **No pop-in.** `cover()` only runs once the clouds are opaque: past 78% cover, a cloud-white sheet
  fills every gap. `beginDescent()` draws the still layer once for the whole island, at the scale it
  will land at, so the three drops never wait on a redraw. The crisp redraw happens about 140 ms after
  the camera settles.
- **Nothing half-done.** If the controller stops early, `stop()` fires any hooks still to come, in
  order. The page always ends either fully on the island or fully on the map. While a swoop runs,
  `openIsland` and `closeIsland` ignore new requests (`swoop.busy`).
- **Reduced motion.** With `prefers-reduced-motion`, the flight becomes a 320 ms fade through
  cloud-white, with every hook firing at the midpoint and no camera movement (`ms = 0`).
- **Body classes.** The page's existing classes still mark the phases: `island-flying` (HUD hidden),
  `island-handoff` (world blurred under the close-up), `island-open` and `show-ui` (panels in, set by
  `ui()` at the last drop).

The camera changes needed for this are small. `flyTo` takes an easing (`'in'`, `'out'`, `'inout'`)
and can skip the redraw on zoom-out. `IslandView` gains `beginDescent()`, `dropBeat(n, ms)` and
`rise(ms)`.

## The living city, by zoom

`CityLife` is created with the close-up's shape and told about every state change (`setState`). It is
drawn in two passes inside `IslandView.frame()`: `drawSea()` after the boats, and `draw()` after the
water sparkles, before turbines, smoke, clouds and smog.

| Zoom (`view.zoom()`, 1 = home) | Shown |
|---|---|
| any | geography, surf and foam, clouds and their shadows, fishing and sailing boats, the clean-up fleet, cargo ships (once you have Roads & Ports), cranes over new builds, festival fireworks |
| < 1.6 | district names (Capital, towns by compass direction, Harbour, Mines & works, Energy park, Farmland), placed without overlapping |
| ≥ 1.25 → 1.55 (fade in) | vehicles on the roads: cars or EVs, lorries between the works and the harbour, farm trucks between farms and towns, buses with Public transit, recycling lorries with Recycling centres. They stop for a moment at each hub. |
| ≥ 2.3 → 2.65 (fade in) | people on the pavements, street lights, parked cars, a dancing crowd with bunting and confetti on the town square when living is 70 or more, clean-up crews picking up litter, exhaust puffs from fuel engines (none from EVs) |

**Culling.** Vehicles always move, since that's cheap, but are drawn only when on screen and zoomed in
enough. People are moved and drawn only when they're on screen and you're close. A frame costs about
0.6 ms on a laptop, and the page holds 60 fps at every zoom.

**Depth.** Agents are drawn after the still layer, so a car could end up drawn over a house that stands
in front of it. To prevent this, the buildings on the tiles just in front of each visible agent are
painted again (`IslandView.redrawPiece`), sorted together with the agents by `i + j`. A lorry goes
behind a tower block and comes out the other side.

**Events.**

- **Building.** When a new upgrade appears in the state, a crane and scaffolding go up over its site
  for 40 seconds.
- **Litter.** Litter that disappears between two states leaves a sparkle where it was.
- **Smog.** Smog eases toward the air quality over a few seconds rather than jumping.

**Pointer.**

- **Hover.** `iso.lifeAt(x, y)` names what's under the pointer, such as "Lorry → Harbour",
  "Cargo ship · unloading" or "Capital · homes", and rings it with a soft pulse.
- **Click.** `iso.pokeAt(x, y)` makes vehicles hop and beep, boats ripple and toot, and districts send
  out a pulse that makes nearby people jump.

## Districts and roads (`zoning.js`)

1. **Centres.**
   - The capital sits at the island's label point.
   - One or two market towns go at a third to two thirds of the island's width away (by island size).
   - The industrial district goes as far from the towns as it can get.
   - The energy park goes on the coast, far from both.
   - The harbour goes on the coast nearest the capital.
2. **Claims.** Each centre claims its nearest tiles, in this order and these shares: capital 14%,
   towns 4.5% each, harbour, industry 20%, energy 5%. The rest is farmland.
3. **Roads.**
   - The capital is a grid of blocks three houses square, and each town gets a cross of streets.
   - Dijkstra joins the capital to every other district, with existing road cheaper (so routes share a
     trunk) and the coastline dearer.
   - Roads are dirt tracks until you build Roads & Ports, then paved, with pavements in towns.
4. **Sites.**
   - Schools, colleges, clinics, the hospital and the water tower ring the capital's square.
   - The power station and recycling yard are in the industrial district.
   - The dam and nuclear plant are on the energy park's coast, alongside its solar and wind plots.
   - The water treatment works and wastewater beds are by the harbour.
   - Parks are at the capital's edge.
5. **Growth.**
   - Houses fill from each town's centre outward, capital first.
   - Mines open outward from the works, and farms spread from the far side.

The world map uses the same layout at its own scale, so your island looks the same in both views.

## Sprites (`tools/sprites`)

- **Kit palette for custom pieces.** The dam, mine headframe, pump jack, water basins, nuclear dome,
  school flag and hospital cross now use the kits' own cool greys and accents, sampled from their colour
  maps, with the same near-matte finish. Every primitive has its scale applied and a 2-segment chamfer,
  so its edges catch the light like the kit pieces do. The headframe gained landings, a red winding
  wheel and a shed, and the pump jack a counterweight.
- **One sun.** Every piece is lit by the same high north-west sun, with a slightly wider disc for
  softer contact shadows on the shadow catcher.
- **Partial renders merge.** A partial run (`--only`) now adds to the earlier partial metadata instead
  of replacing it.
- **Crisp at full zoom.** `pack.py` carries each sprite's edge colour into the transparent pixels around
  it and saves with `exact=True`, so a sprite scaled up at full zoom keeps a clean edge instead of a dark
  fringe. The canvas draws with `imageSmoothingQuality = 'high'`, and the close-up stops zooming before
  the 4× sprites would blur.
- **Shoreline.** Shoreline foam and the shallow-to-deep water gradient are drawn per tile in both
  views (`shoreFoam`, the `shallow` mix).

Rebuilding the sheets:

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/sprites/render.py -- assets-src tools/sprites/out --only dam,tanks,filters,mine-coal,mine-copper,mine-oil,nuclear,school,clinics,hospitals,university
```

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/sprites/render.py -- assets-src tools/sprites/out-top --top --only dam,tanks,filters,mine-coal,mine-copper,mine-oil,nuclear,school,clinics,hospitals,university
```

```bash
python3 tools/sprites/pack.py tools/sprites/out public/img/island && python3 tools/sprites/pack.py tools/sprites/out-top public/img/island top-
```
