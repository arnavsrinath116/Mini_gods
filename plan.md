# Game Design Final — Project Plan

_Last updated: 2026-12-12 · Due: **Wednesday, 2026-12-16** · Solo project (design + all code)_

> Items marked **(proposed)** are suggestions that haven't been confirmed. Confirmed decisions are in **§16 Decisions Log**.
> The balance simulator is in [`sim/simulate.js`](sim/simulate.js). Results are in **§15**.

## 1. Overview

| | |
|---|---|
| **Working title** | TBD |
| **Genre** | Multiplayer, turn-based country-building and trading game with hidden information |
| **Platform** | Website, played on each player's own device |
| **View** | 2D map of an imaginary planet |
| **Players** | 3–15, one country per player |
| **Length** | Always 30 turns (1 turn = 1 year). A turn ends when everyone clicks **Ready** |
| **Brief** | Environmental awareness |
| **Audience** | University students, adults and older players, and some younger players |
| **Best played** | In one room, talking openly, with secret chats between allies |

**Pitch:**
> Every country starts with a little gold, one natural resource and a polluted, unhealthy population, all running on dirty coal power. Over 30 years, players trade with each other, upgrade schools, hospitals and energy, and try to reach good living conditions. Meanwhile, Global Warming and Climate Change rise on meters everyone can see. Countries must secretly fund the fight against them, survive random disasters, and decide whether to rescue neighbors who can't pay. If the planet isn't saved by year 30, everyone loses.

**What the player should learn:** environmental problems cross borders. A country's wealth, health and population all depend on clean land, air and water. Moving off coal costs more at first but pays off.

## 2. Design Pillars

1. **Save the planet or everyone loses.** The global crises are a shared fate.
2. **Build a better country.** Everyone starts polluted and poor and has to reach good living conditions.
3. **Interdependence.** Each country starts with only one resource, so trading is the only way to get the rest.
4. **Hidden information and trust.** Gold, resources, resource quality, contributions and alliances are all secret.
5. **Clean choices are real choices.** Leaving coal costs gold up front but improves health, population and the planet.

## 3. Setup

- One country per player on a generated map (see §12).
- **Each country starts with:**
  - **Gold**: the only currency, used for all trading.
  - **One random natural resource**. The amount depends on the country's **location** on the map, and its **quality** is hidden.
  - **Coal power** for energy, which pollutes.
  - **Population** based on land size.
  - **Bad living conditions**: polluted air, land and water.
- **Two global crises are always active:** 🌡️ **Global Warming** and 🌪️ **Climate Change**.

## 4. Gold & Resources

### Gold (the only currency)
- Used for **all trading**, upgrades, fixing disasters and funding the crises.
- There is **no money and no backup reserve**. A country that runs out of gold **can't save itself**.
- **Gold can be mined, traded and sold.** Mining is **very slow** and the rate **varies by country**.

### Natural resources
| Resource | Main use (proposed) | Pollution (proposed) |
|---|---|---|
| 🛢️ **Oil & Gas** | Fuel. Cleaner than coal | Medium air pollution, some water pollution |
| 🌾 **Agriculture** | Food for the population | Low, but over-farming damages land |
| ⛏️ **Coal** | Fuel for everyone's starting power plants | High air pollution, land damage |
| 🟠 **Copper** | Building material for upgrades | Water and land pollution from mining |

- Each country **starts with one** resource. The amount depends on location.
- A country can also put land into other resources. **(proposed)** These produce at about 40% efficiency from small deposits.
- **Quality:** every country's resource has a **base quality set by its location** (Low / Normal / High), which is hidden from others.
  - Each year, a country can choose to **cut corners**: about 30% more output, but **lower quality** and **more pollution**.
  - The buyer sees the real quality **when the goods arrive**. Every seller has a **public star rating** based on what it has delivered (see Fix 4).
- Non-renewable resources (coal, oil & gas, copper) **run out**.
- **There is no world market.** All trade is **between players**.

## 5. Population & Living Conditions

- **Population** starts based on land size. It **grows** with good living conditions and **shrinks** with bad conditions or too little food.
- **Living conditions** combine **air, land and water quality** with **services** (education, health, infrastructure).
- Everyone starts at **bad** and must reach at least **good**.
- More population means more laborers, which means more production. Healthier, better-educated laborers produce more.

### Government policies
| Policy | Options | Trade-off |
|---|---|---|
| **Tax rate** | Low / Normal / High | More gold vs slower population growth and higher poverty |
| **Work hours** | Relaxed / Normal / Overtime | More production vs worse health |
| **Environmental laws** | Lax / Standard / Strict | More output vs more pollution |
| **Family policy** | Encourage / Neutral / Limit | Population growth vs food demand |

## 6. Upgrades

Four categories, each with three options that have different costs and results. **A country can build all three options in a category, in any order.** The choice is what to build first with limited gold.

| Category | Option 1 | Option 2 | Option 3 |
|---|---|---|---|
| ⚡ **Energy** (everyone starts on coal) | **Solar + wind farms**: cheap, clean, small output, uses farmland | **Hydroelectric**: medium cost, clean, needs clean water | **Nuclear**: very expensive, huge clean output. Needs **about 1.2 million people + the University upgrade** |
| 🎓 **Education** | **Public schools**: cheap, small productivity boost | **Technical colleges**: better mining and farming | **Universities**: expensive, unlock nuclear |
| 🏥 **Health** | **Clinics**: cheap, slower population decline | **Hospitals**: healthier, stronger laborers | **Clean water program**: better water and health |
| 🏗️ **Infrastructure** | **Roads & ports**: more goods reach trade | **Water treatment**: water quality goes up each year | **Public transport & filters**: air quality goes up each year |

## 7. Global Crises

- 🌡️ **Global Warming** rises with everyone's **emissions** from burning coal and oil & gas. It falls with **secret gold and resource contributions**.
- 🌪️ **Climate Change** follows warming **with a delay, up and down**. When it's high, every country gets **more disasters** and **lower yields**.
- Warming **creeps up a little every year** on its own and can only fall about 1.8 points per year (Fix 6).
- **Climate Emergency:** while warming is above 45, contributions count double (Fix 7).
- Both are **public meters**.
- **If a meter maxes out, the game does not end.** Countries keep playing, and they can still overthrow each other.
- **Win condition:** both crises must be **solved and maintained by year 30** (target levels TBD).
- Meters are **scaled to the number of players**, so 3-player and 15-player games are equally hard.

## 8. Local Disasters

- Random disasters hit individual countries, such as air pollution, water pollution, drought, flood or wildfire.
- Each disaster is randomly **mild** (cheap, more time to fix) or **severe** (expensive, little time).
- A country has **2–4 years** to pay for the fix.
- If it can't pay, other countries choose whether to help. If nobody does, the country **collapses** and is eliminated.
- **(proposed)** Disasters are more likely in countries with bad air or water, and everywhere when Climate Change is high.

## 9. Trading, Chat & Alliances

- **Trading:** player-to-player only, with open negotiation. Payment is upfront in gold or resources, and deals can't be broken.
- **Public data:** GDP, population, poverty rate.
- **Hidden data:** gold, resource stocks, resource quality, contributions, alliances.
- **Public chat:** everyone sees it. Non-allies can only talk here.
- **Alliances:**
  - Click another country and choose **Send alliance request**. The other player **accepts or denies** it.
  - Requests and alliances are **secret**. **Nobody can see who is allied with whom.**
  - Allies get a **private chat** and can **see each other's resources**.

## 10. Ways to Earn Gold

| Source | Status |
|---|---|
| **Gold mining**: slow, varies by country | ✅ Decided |
| **Selling resources** to other players | ✅ Decided |
| **Taxes paid in gold**: population × living conditions × tax rate | ✅ **Decided: main income** (Fix 1, §15) |
| **Tourism**: bonus gold when living conditions are good | (proposed) |
| **Carbon dividend**: countries under the emission allowance get a share of polluters' fees | (proposed, Fix 5) |
| **Selling clean energy** from hydro or nuclear to neighbors | (proposed) |

## 11. Turn Structure

| Phase | What happens |
|---|---|
| **1. News** | New year. Crisis meters are updated. New disasters are revealed (mild or severe, with a cost and deadline). |
| **2. Production & income** | Laborers produce resources, mines produce gold, and taxes are collected. |
| **3. Negotiate & trade** | Public chat, secret alliance chats, trades. |
| **4. Decisions** | Set land use and policies, buy upgrades, fix disasters, contribute secretly to crises. |
| **5. Ready** | The year ends when everyone clicks Ready. |
| **6. Resolution** | Food and energy are used up. Pollution, population and living conditions update. Deadlines are checked. Countries out of gold or collapsed are eliminated. |

## 12. Map

**Style:** a hand-painted fantasy archipelago, like the reference image. Each country is **its own island** in a blue-grey ocean:
- Olive and yellow-green textured land with jagged coastlines.
- Frosty, icy patches on some coasts, more of them toward the north and south.
- A light glow and ripple lines around every coast.
- Country names in small serif capitals on each island.

**One island per player, random every game:**
1. Spread one starting point per player across the ocean, kept well apart.
2. Grow each island outward from its point, using noise to make random shapes (long, round, curved, lumpy). Islands grow in turns, so each ends up a **similar size** (fair starting land). A minimum strip of water always separates them.
3. Smooth the shapes, fill any trapped water, and make the coastline jagged.
4. Find each island's **label point** (the spot farthest from the coast), which is also its capital.
5. **Resources and location:** the dealt starting resources (Fix 2) are matched to islands by location, so reserve size depends on where the island sits.

**Technical:** the server picks a **seed** and sends it with the player count. Every device runs the same generator, so they all draw the same map. The map is painted pixel by pixel on a `<canvas>`, and clicking a pixel tells you which country it belongs to. The generator code lives in `shared/mapgen.js` and the painting code in `public/js/maprender.js`.

## 13. Winning & Losing

| Condition | Result |
|---|---|
| A country's gold is **below 0 at the end of the year** | **Eliminated** (there is no backup). During the year, it can still sell resources or get help |
| Disaster not fixed and nobody helps | **Collapse → eliminated** |
| Year 30, both crises **solved and maintained** | **Every surviving country wins** |
| Year 30, crises **not** solved | **Every country collapses. Everyone loses** |
| Meter maxes out before year 30 | Game **continues** until year 30. Comebacks are hard but possible (Fix 7) |
| End of game (win or lose) | **The Reckoning:** all secret contributions are revealed, then a **Legacy Score podium** ranks the survivors 1st / 2nd / 3rd |

## 14. Scope & Schedule

**Due Wednesday: a fully playable game.** 3+ people must be able to play start to finish on their own devices. Built entirely by hand, this is roughly **50–80 hours** of work. With me writing the code, it's possible only if each feature stays simple in its first version.

### Must ship by Wednesday
- [ ] Lobby, room codes, generated map with resource hotspots
- [ ] Gold, 4 resources (one per country), hidden quality, land sliders, depletion, slow gold mining
- [ ] Population, laborers, living conditions
- [ ] Coal power + energy, education, health and infrastructure upgrades
- [ ] Player-to-player trading
- [ ] Public chat, secret alliance requests, alliance chat and visibility
- [ ] Public stats (GDP, population, poverty)
- [ ] 2 crisis meters, secret contributions
- [ ] Mild/severe disasters, help, collapse, elimination
- [ ] End screens

### Stretch
- [ ] Government policies (start with tax rate only)
- [ ] Carbon credits, clean energy exports
- [ ] TV/projector view, visual pollution on the map, end-of-game report

| Day | Goal |
|---|---|
| **Sat 12** | Lock answers to §16; lobby, rooms, map |
| **Sun 13** | Economy: resources, gold, population, living conditions |
| **Mon 14** | Upgrades, trading, chat, alliances, crises, disasters |
| **Tue 15** | UI polish, playtest on 3+ devices, tune numbers |
| **Wed 16** | Fixes and submission |

## 15. Fixes for the Breaking Points (proposed, tested in the simulator)

Each fix below was added to [`sim/simulate.js`](sim/simulate.js) and tested over 300 games per scenario, before vs. after. To re-run the comparison:
```bash
node sim/simulate.js
```

### Fix 1: Taxes are paid in gold → *economy runs out of gold*
- Every year, each country collects **taxes in gold** based on its **population × living conditions × tax rate**. Gold mining stays slow, as a bonus on top.
- **Why it's fun:** growing a healthy, happy population is now how you get rich, and it ties the economy to the environmental theme.
- **Result:** without taxes, every country went bankrupt by about year 10. With taxes, 98–100% of countries survive in cooperative games.

### Fix 2: Deal starting resources from a deck → *missing resources in small games*
- Starting resources are **shuffled and dealt like cards**, so every resource appears before any repeats. With 8 players, each resource appears exactly twice.
- **3-player games** deal **agriculture, coal and copper**. Oil & gas is the backup fuel, so it's the safest one to leave out. Players can still produce it at low efficiency.
- The deal can still follow the map: put the dealt resource's hotspot under each country.
- **Why it's fun:** every game has a full market, and every player knows someone needs what they have.
- **Result:** tested alone, balanced 8-player games went from **70% to 99% wins**. 3-player games with a free rider went from **74% to 91%**.

### Fix 3: Make every starting resource worth having → *farming countries far richer*
Three parts:
- **a. Minerals are worth more per unit** than food, because they run out and food grows back. **Harvests swing with the weather** each year (60%–130%), so farming is steady demand but risky supply.
- **b. Just transition for coal:** after an Education upgrade, a coal country can **retrain workers** to mine another resource at 70% efficiency (instead of 40%). As the world moves off coal, coal countries get a way out, which is a real-world story.
- **c. Treasury upkeep:** gold above 8,000 loses **5% a year** to storage and corruption. Leaders can't run away with the game, and late-game gold has to be spent on upgrades, rescues or the crisis.
- **Result:** the gap between the richest and poorest starting resource went from **4.3× to 2.5×** in cooperative 8-player games. ⚠️ **Only partly fixed.** In balanced games, farming countries are still about 7× richer than coal countries. Real players will trade differently from the bots, so check this in playtests.

### Fix 4: Quality is revealed on delivery → *low quality has no downside*
- When a trade arrives, the buyer **sees the real quality**. Every seller gets a **public quality rating** (stars) based on what they've delivered.
- **Low-quality deposits are bigger** (25% more), and **high-quality deposits are smaller** (15% less). Quality becomes a trade-off rather than luck.
- You can still **bluff once**, but your rating follows you, and buyers can compare it with your public GDP.
- **Why it's fun:** reputation becomes a resource. "Do I trust the 2-star country?" is a real conversation around the table.
- **Result:** low-quality sellers now earn less per unit but sell more, so wealth by quality stays fair (0.9–1.0×). Buyers no longer lose out without knowing.

### Fix 5: Carbon fee and Legacy Score → *free riders*
- **a. Emissions are public:** satellites measure every country's pollution, shown next to its GDP.
- **b. Carbon fee & dividend:** every country has a yearly emission allowance. Going over costs gold per unit. **Half the fees fund the global crisis, and half are paid to countries under the allowance.** Cleaner countries literally get paid.
- **c. Your own pollution hurts you first:** burning fuel damages your own air quality more strongly.
- **d. Legacy Score:** at the end, **all secret contributions are revealed** ("The Reckoning"), and every survivor gets a personal score from living conditions, population, contributions and gold. The team wins or loses together, but players also compete for first place.
- **Why it's fun:** a dramatic reveal at the end, and a reason to stay generous even when nobody's watching.
- **Result:** tested alone, the carbon fee raised balanced-game wins from **70% to 97%**. ⚠️ **Partly fixed.** Free riders still end with about **1.8× more gold**, but they **finish in the bottom third** of the Legacy Score. Public emissions and the final reveal create social pressure that the simulator can't measure, so test it with real players.

### Fix 6: The planet heals slowly and backslides → *cooperative games too easy*
- **Warming can drop at most 1.8 points per year**, no matter how much is spent.
- Warming **creeps up 0.5 per year on its own** (existing pollution), so players must keep paying to hold their progress.
- To win, both meters must stay **on target for the final 3 years**.
- **Why it's fun:** reaching the target isn't the end. Players have to keep cooperating to the last year, or the meter slides back.
- **Result:** perfect cooperation reaches the target around **year 17**, then has to hold it for 13 more years. The more players cooperate, the more often they win:

| Players (8) | Team win |
|---|---|
| All cooperative | 100% |
| All moderate | 37% |
| Half free riders | 37% |
| Late wake-up (selfish for 10 years, then cooperative) | 30% |
| All selfish | 0% |

### Fix 7: Comebacks are hard but possible → *nothing to play for after the meter maxes*
- **Climate Change follows Global Warming with a delay, in both directions.** Before, Climate Change almost never came back down once it was high. Now, when players bring warming down, climate change follows a few years later.
- **Climate Emergency:** while warming is above **45**, contributions count **double**. A world in crisis rallies together.
- **Legacy Score podium** (Fix 5d): even in a lost game, every player is still competing for 1st place.
- **Why it's fun:** a team that messed up early can still pull off a dramatic comeback, but only if everyone commits.
- **Result:** a team that is selfish for the first 10 years and then cooperates wins **30%** of the time (was 0%). The all-selfish world still always loses.

### Results summary (300 games each, before → after all fixes)

| Scenario | Team win | Target first reached | Free rider's gold vs. cooperator | Richest ÷ poorest starting resource |
|---|---|---|---|---|
| All cooperative, 3 / 8 / 15 players | 100% → 100% | year 15 → 17 (then must hold) | — | 4–7× → **2–4×** |
| All moderate, 8 players | 72% → **37%** | year 25 → 29 | — | 7.5× → 7.0× |
| All selfish, 8 players | 0% → 0% | never | — | — |
| 7 cooperative + 1 free rider | 100% → 100% | year 17 → 19 | 1.8× → 1.9× (bottom third on Legacy Score) | 4.3× → 3.3× |
| 4 cooperative + 4 free riders | 63% → **37%** | year 25 → 28 | 1.4× → 1.3× | — |
| 3 players: 2 cooperative + 1 free rider | 74% → **87%** | year 21 → 23 | 1.6× → 2.0× | — |
| Late wake-up (selfish 10 years, then cooperative) | 16% → **30%** | year 28 → 29 | — | — |

### Fixes I tried and rejected
- **Copper upkeep for every upgrade:** caused copper shortages, and living conditions fell for everyone.
- **Lower farm yields:** countries went hungry about twice as often.
- **Home farms** (everyone farms well): hunger halved, but free riders became **3× richer**.
- **Emergency only above 90 / faster healing at high warming:** made no difference to comebacks. The real blocker was that Climate Change couldn't come back down.
- **Very slow healing (0.7–1.1 per year):** moderate teams almost never won (4–9%).

### Still not fixed
- ~~**Hunger is common.**~~ Fixed in the game build (see Decisions Log, *Food made easier*).
- **Disasters bankrupt countries nobody helps.** A severe disaster late in the game costs about 5,000 gold (about 5 years of income) with a 2-year deadline. Without aid from others, about 1 in 5 countries collapses. This may be intended (it pushes players to help each other). Check in the playtest.
- **Farming countries are still the richest** in moderate games (Fix 3).
- **Free riders still end about 2× richer** in gold. They lose on the Legacy Score instead; test the social side with real players.

## 16. Decisions Log

All questions so far are answered:

| Question | Decision |
|---|---|
| Main income | ✅ **Taxes paid in gold** |
| Elimination timing | ✅ **End of the year.** Gold can dip below 0 during the year; out if still below 0 at resolution |
| Resource quality | ✅ **Base quality set by location**, plus a yearly **cut corners** choice (more volume, lower quality, more pollution) |
| Third energy option | ✅ **Solar + wind farms** (cheap, small output, uses farmland) |
| Nuclear requirement | ✅ **About 1.2 million people + University upgrade** |
| Upgrade options | ✅ **Build all three in any order** |
| Carbon fee & dividend | ✅ **Keep it** (Fix 5b) |
| Legacy Score | ✅ **Podium at the end**, after revealing all contributions |
| Comebacks | ✅ **Hard but possible** (Fix 7) |
| Due Wednesday | ✅ **Fully playable game** |
| Starting resources | ✅ Dealt like cards (Fix 2) |
| Quality reveal | ✅ On delivery + public star ratings (Fix 4) |
| Winning target | ✅ Both meters on target for the final 3 years (Fix 6) |
| Food made easier | ✅ Farm yield 14→20. Every country farms at 60% (other non-specialty resources stay at 40%). Spoilage 30%→15%/yr. Start with 1.5 years of food. Hunger hurts less (living −12, population −10% at 0 food). Energy shortages hit farms only half as hard. Bot test: hungry years 65–72% → 19–20% |
| Renamed Mini Gods + new UI | ✅ Map-first screen: the HUD fades out when the mouse is still. Clicking your island opens an isometric close-up (population, air/land/water, clean vs fossil energy, civilization age) with Build and Laws tabs. Clicking another island opens a card (trade, alliance, aid). Trade, Crisis Fund, Chat and Chronicle live in a side panel. An 11-step spotlight tutorial runs on first join and from the ? button. |
| Littering, education and surroundings | ✅ Land and water now get dirtier from what surrounds them: people litter unless taught (Public schools stop 60%, colleges and university the rest), dirty air settles as acid rain, dirty land runs off into water, and the shared sea drifts toward the world's average. Land and water heal 2.6 a year (was 2) so educated islands come out ahead. The island close-up shows litter in the streets and on the sea, and its water, land and sky change colour with cleanliness. Balance check over 30 games: year-20 land/water/living for the computer rulers ≈ before (29/55/49 vs 31/60/51). |

### Still to decide while building
- **Exact numbers** (costs, yields, allowance, tax rates) are drafts in `sim/simulate.js`. Tune them after the Tuesday playtest.
- **Food supply:** tuned on 2026-12-12 (see above). The game's numbers now live in `shared/rules.js`; `sim/simulate.js` still has the old ones.
| Island art from Kenney kits | ✅ The island close-up's pieces are now Kenney's CC0 3D kits (City Kit Suburban, Commercial, Industrial, Nature Kit), rendered in Blender at the view's exact angle by `tools/sprites/render.py` and packed by `tools/sprites/pack.py` into `public/img/island/`. Each piece comes in three looks by living conditions: run-down below 40 (faded, grimy, brown trees), tidy 40–69, thriving 70+ (brighter, with flowers and bushes). Allies' towns use their own living conditions. Pieces no kit has (dam, mine entrance, copper headframe, oil pump, basins, dome, flag, red cross) are modelled in the script. Smoke, steam, turbine blades and pump beams still animate on top. The old drawn shapes remain as the fallback while the sheets load. |
| World view in island tiles | ✅ The world map is now drawn by the island close-up's renderer (`WorldView` in `public/js/island.js`): the whole map in isometric tiles and Kenney pieces, filling the screen at any shape (16:9 included) and framed so every country shows. Scroll to zoom in, drag to pan. You see your own buildings and your allies' towns; strangers show bare land and woods. Gold outline for you, teal for allies, white for the one under the pointer; names, smog, disaster and fallen markers follow the view. Open sea is one pattern fill; the view redraws its base when you stop moving. |
| Unlimited gold and goods in solo | ✅ In single player the human's gold and every good are topped up to 1,000,000 after every action and year (`R.unlimited`), shown as ∞ in the HUD. Computer rulers play normally. |
| World map from straight above | ✅ The world view is now a top-down map of square tiles (16 px), with the same Kenney pieces rendered from straight above (`render.py --top`, packed as `top-*.webp` + `atlas-top.json`). Steps in height show as a lit and a shaded tile edge. Clicking your island flies the camera down onto it (0.7 s, eased, zoom in log space), then the isometric close-up settles in over it; closing flies back out to where you were. Reduced motion skips the flight. |
| One continuous zoom into your island | ✅ The close-up is now one full-screen scene (no card frame): the island sits left of a side panel that floats over the sea. Opening: the world camera glides down (0.95 s); over its last part the map blurs out of focus as the close-up sharpens in at the same spot; then the title, chips and side panel slide in. Closing runs it backwards. |
| Ambient life | ✅ Both views: surf lapping on every shore, sail and fishing boats wandering the open water with wakes (they turn before the coast), cloud banks drifting on the wind with their shadows (thinning as you zoom in on the map), and now and then a flock of birds. Shared code works in tile coordinates; each view supplies its projection. Frozen under reduced motion. |
| More clean-up upgrades | ✅ Three new categories, three upgrades each, cheap → dear. **Clean air:** Reforestation (air +2, land +1, more trees), Smokestack scrubbers (fuel smoke −35%, pale smoke), Electric vehicles (air +4, needs solar). **Clean land:** Recycling centres (−40% litter, land +1, new sorting-yard piece), Mine reclamation (mining dirties land −50%, land +1, pits replanted), Regenerative farming (land +3, heavy farming no longer wears the soil, −30% runoff, needs colleges). **Clean water:** Wetlands & mangroves (water +2, −50% runoff, reeds on your coast), Industrial wastewater filters (mines and wells dirty water −50%, new filter-bed piece), Ocean cleanup fleet (water +4, the shared sea can no longer drag you down, cleanup boats with booms, needs roads & ports). Effects are fields on the upgrade (`air`, `airCut`, `mineCut`, `litterCut`, `runoffCut`, `farmOk`, `seaGuard`…) summed by `Game.upSum`. Living conditions count only Education, Health and Infrastructure as services, so the new nine help through cleaner air, land and water instead. Computer rulers build them too. 10 new checks. |
| Tutorial as a 25 second video | ✅ The 11-step spotlight tour was too long. Replaced by a small player that opens on your first game (and from **?** / Menu → How to play): a 25 s, 1280×720 H.264 video (`public/video/tutorial.mp4`, 2.4 MB, poster `tutorial.jpg`) recorded from a real solo game with captions burned in: the world, the two crisis bars, flying into your island, building, trade and the Crisis Fund, ending the year. One line under it sums up each year. Skip, Escape or clicking outside closes it; click or Space pauses; reduced motion waits for Play. |
| Less text | ✅ Every panel was paragraphs. Now numbers, bars and small icon tags, with the full sentence kept as a hover tooltip. **Overview:** room / living / towns as three tiles; each pollution cause is one line (−0.8 land −0.4 water) with a gold shortcut that jumps to the upgrade that fixes it (Public schools, Scrubbers, Wetlands, Clean power); food/energy say "needed · ready"; when short, *Buy it* / *Land use* buttons instead of advice. **Build:** effect tags from `fx` on each upgrade (+25 ⚡, +2 air +1 land, −35% smoke…), services also show *Living*. **Laws:** each choice shows its effect under its name (−25% tax · +growth). **Trade / Crisis:** fine print moved into tooltips; the win rule is one highlighted line and the rest three one-liners. **Chronicle:** server news shortened; the year report is now one net-gold line (details in Nation). Solo players no longer pay hoarding upkeep on their endless gold, which made that net figure absurd. Tutorial video re-recorded with the new screens. |
| The close-up is a map too | ✅ Your island view now pans (drag) and zooms (wheel) like the world map, over the whole world drawn in the 2:1 view at your island's scale, so you can look across to your neighbours. Hover one for its name and a white outline; click it for the same card as on the world map (Trade, Secret alliance, Send aid). Neighbours' names are drawn only where the title, panel and dock leave the sea clear. The dock stays at the bottom: Trade, Crisis, Chat and Chronicle open their drawer over the island instead of leaving it; Nation goes back to your island's panel, then out to the world. Escape closes the menu, then a drawer, then a card, then the island. The camera, hit test and outlines are now shared code in `IslandView`; `WorldView` keeps only its top-down geometry. The stat chips moved up under the title to make room for the dock. |
| Playtest fixes (Dec 15) | ✅ From the playtest notes. **Quality in trades:** every island's specialty and the quality it ships at (Low ×0.6, Normal ×1, High ×1.3) show on the map, on its card, on trade partners and on every offer; quality is snapshotted when a trade is accepted. **Year timer:** the host picks No timer, 1, 2, 3 (default) or 5 minutes in the lobby; when it runs out the year ends for everyone (solo has none). **Locked in:** End Year takes a second click and can't be taken back; after it only chat works until the next year (computer rulers still answer offers). Map pins show a lock on rulers who are done. **Resources tab:** stores, land use, quality and cut corners, and the coal retraining moved out of Laws and Overview into their own tab. **Declined offers** (and withdrawn or failed ones) leave the trade lists; the toast and the Chronicle still say so. |
| Every good builds something | ✅ Buildings used to cost gold + copper, so the copper island held everyone's growth hostage. Now each costs gold plus one or two of food (schools, clinics, forests, wetlands, farming), coal (dams, scrubbers, water treatment, steel), oil & gas (roads, hospitals, recycling, the cleanup fleet) and copper (solar, EVs, the grid): every good is needed by 6–9 buildings. Farms now need far less energy per unit than mines (0.05 vs 0.15), so food islands are no longer the hungriest for fuel; coal and copper yields went up (8→10, 4→5) with copper's pollution per unit cut to match. Measured on the real engine, 5 computer rulers × 100 games: survival by specialty went from 82–98% to 86–95%. Computer rulers buy missing materials with a margin and build something else when one is short. |
| Type and colour | ✅ The smallest text went up a step (nothing under 11px), faint text has more contrast, panels have more room, and each good has one colour everywhere: gold, green food, grey coal, blue oil & gas, orange copper. |
| Your island alone, at city scale | ✅ Replaces *The close-up is a map too*: the close-up now shows only your island (46 tiles across) in open sea under a hazy horizon, with pan and zoom kept over the island and its coast. Neighbours are reached from the dock and drawers. The island is laid out in districts (`public/js/zoning.js`, fixed by the map seed): a capital on a street grid, one or two market towns, a harbour, mines & works, an energy park and farmland, all joined by roads (dirt until Roads & Ports, then paved). See `docs/map-architecture.md`. |
| Sky swoop | ✅ Opening your island no longer crossfades. The world camera punches in toward your capital as clouds close over it, the close-up is swapped in behind full cover, and the camera drops onto the island in three beats (outline, districts, playable view) as the clouds part and the panels slide in. Closing climbs back out the same way. With reduced motion it is a short fade. `public/js/skyswoop.js`. |
| A living city | ✅ Cars (or EVs), lorries, farm trucks, buses and recycling lorries drive between districts and stop at each; people walk the pavements; cargo ships call at the harbour. What you see depends on zoom: district names from far out, traffic from mid zoom, people, street lights and parked cars up close, and nothing is drawn off screen. Events: a festival on the town square when living is 70+, cranes over anything just built, clean-up crews, sparkles where litter was cleared, and smog that eases away as the air improves. Hover names things; click makes cars beep, boats toot and districts pulse. `public/js/citylife.js`. |
| Custom pieces match the kits | ✅ The dam, headframe, pump jack, basins, dome, flag and cross were re-rendered in the Kenney kits' palette and finish with chamfered edges, and the sprite sheets bleed edge colour into clear pixels so they stay crisp at full zoom. |
