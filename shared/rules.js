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
  yield: { agri: 20, coal: 8, oil: 6, copper: 4 },   // per 10k workers at 100% land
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
  energyPerUnit: 0.15,           // energy needed per unit produced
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

// 4 categories × 3 options. Every option can be built, in any order.
export const UPGRADES = [
  { id: 'solar', cat: 'Energy', name: 'Solar + wind farms', cost: 1500, copper: 15, clean: 25,
    desc: '+25 clean energy. Cheap, but small output.' },
  { id: 'hydro', cat: 'Energy', name: 'Hydroelectric dam', cost: 3000, copper: 25, clean: 60,
    desc: '+60 clean energy.', req: 'Water quality 40+', ok: c => c.env.water >= 40 },
  { id: 'nuclear', cat: 'Energy', name: 'Nuclear plant', cost: 7000, copper: 40, clean: 160,
    desc: '+160 clean energy. Huge output.', req: '1.2M people + University',
    ok: c => c.pop >= 1200 && c.upgrades.includes('university') },

  { id: 'schools', cat: 'Education', name: 'Public schools', cost: 1200, copper: 0, prod: 0.08,
    desc: '+8% worker productivity. Taught people stop littering (−60% litter). Coal countries can retrain workers.' },
  { id: 'colleges', cat: 'Education', name: 'Technical colleges', cost: 2500, copper: 10, output: 0.15,
    desc: '+15% mining and farming output. −20% litter.' },
  { id: 'university', cat: 'Education', name: 'University', cost: 4500, copper: 20, prod: 0.08,
    desc: '+8% productivity. Unlocks nuclear power. −20% litter: no one litters any more.' },

  { id: 'clinics', cat: 'Health', name: 'Clinics', cost: 1200, copper: 0, growth: 0.005,
    desc: 'Population grows faster (+0.5%/yr).' },
  { id: 'hospitals', cat: 'Health', name: 'Hospitals', cost: 2500, copper: 10, prod: 0.08,
    desc: 'Healthier, stronger workers (+8% productivity).' },
  { id: 'cleanwater', cat: 'Health', name: 'Clean water program', cost: 3500, copper: 15, water: 3,
    desc: 'Water quality +3 every year.' },

  { id: 'roads', cat: 'Infrastructure', name: 'Roads & ports', cost: 1500, copper: 15, tax: 0.1,
    desc: '+10% taxes, −10% running costs.' },
  { id: 'watertreat', cat: 'Infrastructure', name: 'Water treatment', cost: 2500, copper: 15, water: 3,
    desc: 'Water quality +3 every year.' },
  { id: 'transit', cat: 'Infrastructure', name: 'Public transport & filters', cost: 3000, copper: 20, air: 3,
    desc: 'Air quality +3 every year.' },
];
export const UPGRADE = Object.fromEntries(UPGRADES.map(u => [u.id, u]));

export const POLICIES = {
  tax:    { name: 'Tax rate', options: { low: 'Low', normal: 'Normal', high: 'High' },
            help: 'Low: −25% taxes, faster growth. High: +30% taxes, slower growth, more poverty.' },
  work:   { name: 'Work hours', options: { relaxed: 'Relaxed', normal: 'Normal', overtime: 'Overtime' },
            help: 'Relaxed: −10% output, better living. Overtime: +15% output, worse living.' },
  env:    { name: 'Environmental laws', options: { lax: 'Lax', standard: 'Standard', strict: 'Strict' },
            help: 'Lax: +10% output, +40% pollution. Strict: −10% output, −40% pollution.' },
  family: { name: 'Family policy', options: { encourage: 'Encourage', neutral: 'Neutral', limit: 'Limit' },
            help: 'Encourage: +1% population growth/yr. Limit: −1%.' },
};
