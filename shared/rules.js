// All game numbers in one place. They come from the balance simulator (sim/simulate.js)
// and are drafts: tune them after playtesting.

export const RES = ['agri', 'coal', 'oil', 'copper'];
export const RES_NAMES = { agri: 'Agriculture', coal: 'Coal', oil: 'Oil & Gas', copper: 'Copper' };

export const RULES = {
  years: 30,
  minPlayers: 3,
  maxPlayers: 15,

  // Countries
  startGold: 5000,
  basePop: 1000,                 // thousands of people for an average-sized island
  popCapMult: 2.2,               // max population = start population × this
  startEnv: 30,                  // air / land / water quality (0–100). Everyone starts polluted.
  envHeal: 2.6,                  // land and water heal this much a year on their own
  // what dirties land and water from around them, per year
  litterLand: 0.8, litterWater: 0.45,  // per million people who were never taught not to litter
  eduSchools: 0.6, eduColleges: 0.2, eduUniversity: 0.2,   // how much of the littering each school level stops
  fallout: 0.015,                // dirty air settles on land and water: per point of air below 50
  runoff: 0.015,                 // dirty land washes into the water: per point of land below 50
  seaMix: 0.08,                  // the sea is shared: water drifts this share toward the world's average
  goodLiving: 60,
  unlimited: 1000000,             // solo: the human's gold and every good are topped up to this

  // Gold income & costs
  fixedIncome: 200,
  taxPerPop: 1.5,                // gold per 1,000 people, scaled by living conditions
  tourismPerPop: 0.5,            // bonus when living conditions are good
  servicesPerPop: 0.4,           // yearly cost of running the country
  upkeepRate: 0.03,              // yearly upkeep as a share of everything you've built
  treasuryAbove: 8000,           // gold above this loses treasuryRate per year
  treasuryRate: 0.05,
  goldMine: [0, 60],             // gold mined per year (varies by country)

  // Production
  yield: { agri: 20, coal: 10, oil: 6, copper: 5 },   // per 10k workers at 100% land
  refPrice: { agri: 4.5, coal: 7, oil: 11, copper: 16 }, // used for GDP and resource contributions
  reserves: { coal: 1500, oil: 1200, copper: 900 },  // starting deposits of your specialty (× location)
  otherReserve: 100,             // small deposits of everything else
  otherEff: 0.4,                 // mining something that isn't your specialty
  agriEff: 0.6,                  // every country can farm at 60% even if it isn't its specialty
  startFoodYears: 1.5,           // starting food stock, in years of food
  hungerLiving: 12,              // living conditions lost at 100% food missing
  hungerGrowth: 0.1,             // population lost per year at 100% food missing
  retrainEff: 0.7,               // coal countries after retraining (just transition)
  location: [0.6, 1.4],
  weather: [0.6, 1.3],           // farming yield swing each year
  qualityTiers: [
    { name: 'Low', q: 0.6, amount: 1.25 },
    { name: 'Normal', q: 1.0, amount: 1.0 },
    { name: 'High', q: 1.3, amount: 0.85 },
  ],
  cutCornersOutput: 1.3,
  cutCornersPollution: 1.2,

  // Needs
  foodPerPop: 0.1,               // agriculture per 1,000 people per year
  spoil: 0.15,                   // share of leftover food that spoils each year
  energyPerPop: 0.04,
  // energy needed per unit produced: a ton of grain takes far less power than a ton of copper
  energyPerUnit: { agri: 0.05, coal: 0.15, oil: 0.15, copper: 0.12 },
  fuel: { coal: { energy: 1, co2: 1.0 }, oil: { energy: 1.5, co2: 0.6 } },

  // Global crises
  warming0: 40, climate0: 30,
  winWarming: 20, winClimate: 25, holdYears: 3,
  co2ToWarming: 0.05,
  mitigationCost: 120,           // gold per warming point removed, per player
  drift: 0.5,                    // warming creeps up this much every year
  maxDrop: 1.8,                  // warming can fall at most this much per year
  emergencyAt: 45, emergencyMult: 2,
  climateFollow: 0.15,

  // Carbon fee & dividend: allowance shrinks from 60 to 20 over the game
  allowanceStart: 60, allowanceEnd: 20, allowanceStep: 3,
  carbonFee: 25,

  // Disasters
  disasterBase: 0.06,
  collapseYears: 2,
  lateFixMult: 1.5,
};

export const SEVERITY = {
  mild:   { name: 'Mild',   cost: [300, 900],   deadline: 4, envHit: 2 },
  severe: { name: 'Severe', cost: [1500, 4000], deadline: 2, envHit: 4 },
};

export const DISASTERS = [
  { id: 'airpol',   name: 'Air pollution crisis',            env: 'air' },
  { id: 'waterpol', name: 'Water pollution: fish are dying', env: 'water' },
  { id: 'drought',  name: 'Drought',                         env: 'land', agri: 0.7 },
  { id: 'flood',    name: 'Flood',                           env: 'land' },
  { id: 'wildfire', name: 'Wildfire',                        env: 'air' },
  { id: 'spill',    name: 'Toxic spill',                     env: 'water' },
];

// What each building is made of. Every good builds something, so no one specialty holds the rest
// hostage: food feeds the builders of schools, clinics and new forests; coal makes the steel and
// concrete for dams and scrubbers; oil & gas paves roads and fuels the fleets; copper wires the grid.
export const MATERIALS = ['agri', 'coal', 'oil', 'copper'];

// 7 categories × 3 options. Every option can be built, in any order (some need another first).
// What an upgrade can do, every year once built:
//   air / land / water: that much cleaner          clean: clean energy
//   airCut: burning fuel dirties the air this share less       mineCut: mining dirties the land this share less
//   waterCut: mines and oil wells dirty the water this share less    litterCut: this share less litter
//   runoffCut: this share less dirty land washing into the water     farmOk: heavy farming no longer wears the soil
//   seaGuard: dirty water from other islands no longer drifts to your coast
export const UPGRADES = [
  { id: 'solar', cat: 'Energy', name: 'Solar + wind farms', cost: 1500, mat: { copper: 15 }, clean: 25,
    fx: [['energy', '+25']],
    desc: '+25 clean energy. Cheap, but small output.' },
  { id: 'hydro', cat: 'Energy', name: 'Hydroelectric dam', cost: 3000, mat: { coal: 40 }, clean: 60,
    fx: [['energy', '+60']],
    desc: '+60 clean energy.', req: 'Water quality 40+', ok: c => c.env.water >= 40 },
  { id: 'nuclear', cat: 'Energy', name: 'Nuclear plant', cost: 7000, mat: { copper: 25, coal: 30 }, clean: 160,
    fx: [['energy', '+160']],
    desc: '+160 clean energy. Huge output.', req: '1.2M people + University',
    ok: c => c.pop >= 1200 && c.upgrades.includes('university') },

  { id: 'schools', cat: 'Education', name: 'Public schools', cost: 1200, mat: { agri: 40 }, prod: 0.08,
    fx: [['people', '+8% work'], ['land', '−60% litter']],
    desc: '+8% worker productivity. Taught people stop littering (−60% litter). Coal countries can retrain workers.' },
  { id: 'colleges', cat: 'Education', name: 'Technical colleges', cost: 2500, mat: { coal: 15, copper: 5 }, output: 0.15,
    fx: [['factory', '+15% output'], ['land', '−20% litter']],
    desc: '+15% mining and farming output. −20% litter.' },
  { id: 'university', cat: 'Education', name: 'University', cost: 4500, mat: { copper: 15, oil: 10 }, prod: 0.08,
    fx: [['people', '+8% work'], ['energy', 'Nuclear'], ['land', '−20% litter']],
    desc: '+8% productivity. Unlocks nuclear power. −20% litter: no one litters any more.' },

  { id: 'clinics', cat: 'Health', name: 'Clinics', cost: 1200, mat: { agri: 40 }, growth: 0.005,
    fx: [['people', '+0.5% growth']],
    desc: 'Population grows faster (+0.5%/yr).' },
  { id: 'hospitals', cat: 'Health', name: 'Hospitals', cost: 2500, mat: { oil: 20 }, prod: 0.08,
    fx: [['people', '+8% work']],
    desc: 'Healthier, stronger workers (+8% productivity).' },
  { id: 'cleanwater', cat: 'Health', name: 'Clean water program', cost: 3500, mat: { coal: 15, copper: 5 }, water: 3,
    fx: [['water', '+3']],
    desc: 'Water quality +3 every year.' },

  { id: 'roads', cat: 'Infrastructure', name: 'Roads & ports', cost: 1500, mat: { oil: 30 }, tax: 0.1,
    fx: [['gold', '+10% tax'], ['gold', '−10% costs']],
    desc: '+10% taxes, −10% running costs.' },
  { id: 'watertreat', cat: 'Infrastructure', name: 'Water treatment', cost: 2500, mat: { coal: 20 }, water: 3,
    fx: [['water', '+3']],
    desc: 'Water quality +3 every year.' },
  { id: 'transit', cat: 'Infrastructure', name: 'Public transport & filters', cost: 3000, mat: { oil: 15, copper: 10 }, air: 3,
    fx: [['air', '+3']],
    desc: 'Air quality +3 every year.' },

  { id: 'forests', cat: 'Clean air', name: 'Reforestation', cost: 1000, mat: { agri: 50 }, air: 2, land: 1,
    fx: [['air', '+2'], ['land', '+1']],
    desc: 'Plant new forests: air +2 and land +1 every year. Your island grows more trees.' },
  { id: 'scrubbers', cat: 'Clean air', name: 'Smokestack scrubbers', cost: 2400, mat: { coal: 25 }, airCut: 0.35,
    fx: [['air', '−35% smoke']],
    desc: 'Burning coal, oil and gas dirties the air 35% less. The smoke turns pale.' },
  { id: 'evs', cat: 'Clean air', name: 'Electric vehicles', cost: 4500, mat: { copper: 25, oil: 10 }, air: 4,
    fx: [['air', '+4']],
    desc: 'Air +4 every year: cars and buses run on clean power.', req: 'Solar + wind farms', ok: c => c.upgrades.includes('solar') },

  { id: 'recycling', cat: 'Clean land', name: 'Recycling centres', cost: 1200, mat: { oil: 15 }, land: 1, litterCut: 0.4,
    fx: [['land', '+1'], ['land', '−40% litter']],
    desc: '−40% litter, and land +1 every year: rubbish is sorted and reused.' },
  { id: 'reclaim', cat: 'Clean land', name: 'Mine reclamation', cost: 2800, mat: { agri: 40, coal: 10 }, land: 1, mineCut: 0.5,
    fx: [['land', '+1'], ['land', '−50% mine dirt']],
    desc: 'Mining dirties the land 50% less, and worked-out pits are replanted. Land +1 every year.' },
  { id: 'regen', cat: 'Clean land', name: 'Regenerative farming', cost: 3600, mat: { agri: 60 }, land: 3, runoffCut: 0.3, farmOk: true,
    fx: [['land', '+3'], ['water', '−30% runoff'], ['agri', 'No soil wear']],
    desc: 'Land +3 every year. Heavy farming no longer wears out the soil, and 30% less runoff.', req: 'Technical colleges', ok: c => c.upgrades.includes('colleges') },

  { id: 'wetlands', cat: 'Clean water', name: 'Wetlands & mangroves', cost: 1500, mat: { agri: 40 }, water: 2, runoffCut: 0.5,
    fx: [['water', '+2'], ['water', '−50% runoff']],
    desc: 'Water +2 every year, and reeds along your coast catch half the runoff from the land.' },
  { id: 'wastewater', cat: 'Clean water', name: 'Industrial wastewater filters', cost: 2600, mat: { copper: 10, oil: 10 }, waterCut: 0.5,
    fx: [['water', '−50% mine dirt']],
    desc: 'Mines and oil wells dirty the water 50% less.' },
  { id: 'oceanclean', cat: 'Clean water', name: 'Ocean cleanup fleet', cost: 5000, mat: { oil: 30, copper: 10 }, water: 4, seaGuard: true,
    fx: [['water', '+4'], ['shield', 'Blocks dirty sea']],
    desc: 'Water +4 every year. Boats sweep your sea clean, and dirty water from other islands no longer drifts to your coast.', req: 'Roads & ports', ok: c => c.upgrades.includes('roads') },
];
/** The services people feel in their daily lives (each lifts living conditions). */
export const SERVICE_CATS = ['Education', 'Health', 'Infrastructure'];
export const UPGRADE = Object.fromEntries(UPGRADES.map(u => [u.id, u]));

export const POLICIES = {
  tax:    { name: 'Tax rate', options: { low: 'Low', normal: 'Normal', high: 'High' },
            help: 'Low: −25% taxes, faster growth. High: +30% taxes, slower growth, more poverty.',
            fx: { low: '−25% tax · +growth', high: '+30% tax · −growth' } },
  work:   { name: 'Work hours', options: { relaxed: 'Relaxed', normal: 'Normal', overtime: 'Overtime' },
            help: 'Relaxed: −10% output, better living. Overtime: +15% output, worse living.',
            fx: { relaxed: '−10% output · +living', overtime: '+15% output · −living' } },
  env:    { name: 'Environmental laws', options: { lax: 'Lax', standard: 'Standard', strict: 'Strict' },
            help: 'Lax: +10% output, +40% pollution. Strict: −10% output, −40% pollution.',
            fx: { lax: '+10% output · +40% dirt', strict: '−10% output · −40% dirt' } },
  family: { name: 'Family policy', options: { encourage: 'Encourage', neutral: 'Neutral', limit: 'Limit' },
            help: 'Encourage: +1% population growth/yr. Limit: −1%.',
            fx: { encourage: '+1% people a year', limit: '−1% people a year' } },
};

// ---- The Global Summit: every 5 years the nations vote on new rules for everyone ----
// Three motions are drawn each summit from those not yet passed. A motion passes with more
// Yes than No votes among the nations that vote, and applies to every nation from the next year.
// planet: +1 helps cool the planet, −1 hurts it (the computer rulers use this to decide).
export const SUMMIT = { every: 5, motions: 3 };
export const MOTIONS = [
  { id: 'carbontax', name: 'Carbon Tax Treaty', planet: 1,
    fx: [['gold', 'Fee 25 → 40']],
    desc: 'The carbon fee rises from 25 to 40 gold for every ton of CO₂ over the free allowance.' },
  { id: 'tightcap', name: 'Tighter Carbon Cap', planet: 1,
    fx: [['factory', 'Allowance −15']],
    desc: 'Every nation’s free carbon allowance is cut by 15 tons a year (never below 5).' },
  { id: 'greentech', name: 'Green Tech Sharing', planet: 1,
    fx: [['energy', 'Energy builds −30%']],
    desc: 'Nations share their designs: solar farms, dams and nuclear plants cost 30% less gold.' },
  { id: 'levy', name: 'Climate Levy', planet: 1,
    fx: [['fund', '150 gold a year each']],
    desc: 'Every nation pays 150 gold a year into the Crisis Fund. It counts as that nation’s gift.' },
  { id: 'relief', name: 'Disaster Relief Pact', planet: 0,
    fx: [['alert', 'Disasters −40%'], ['gold', '60 gold a year']],
    desc: 'Fixing a disaster costs 40% less gold, but every nation pays 60 gold a year into the relief pool.' },
  { id: 'education', name: 'Schools and Clinics for All', planet: 0,
    fx: [['cap', 'Education −40%'], ['cross', 'Health −40%']],
    desc: 'Education and Health buildings cost 40% less gold.' },
  { id: 'industry', name: 'Industry First', planet: -1,
    fx: [['factory', '+10% output'], ['air', '+25% pollution']],
    desc: 'Red tape is cut: every nation produces 10% more, but all industry pollutes 25% more.' },
  { id: 'workweek', name: 'Shorter Work Week', planet: 0,
    fx: [['heart', '+3 living'], ['factory', '−8% output']],
    desc: 'Living conditions +3 in every nation, but every nation produces 8% less.' },
  { id: 'mining', name: 'Mining Moratorium', planet: 1,
    fx: [['coal', '−20% mining'], ['land', '−50% mine damage']],
    desc: 'Coal, oil & gas and copper output falls 20% everywhere, and mines do half as much damage to land and water.' },
  { id: 'openbooks', name: 'Open Books', planet: 1,
    fx: [['eye', 'Gifts are public']],
    desc: 'From now on, everyone can see how much each nation has given to the Crisis Fund.' },
];
export const MOTION = Object.fromEntries(MOTIONS.map(m => [m.id, m]));
