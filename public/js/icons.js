// Mini Gods line icons (24×24, drawn with currentColor). icon('gold') → SVG string.
const P = {
  gold: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/>',
  agri: '<path d="M12 21V7"/><path d="M12 11c-3 0-4.5-2-4.5-4.5 3 0 4.5 2 4.5 4.5z"/><path d="M12 11c3 0 4.5-2 4.5-4.5-3 0-4.5 2-4.5 4.5z"/><path d="M12 16.5c-3 0-4.5-2-4.5-4.5 3 0 4.5 2 4.5 4.5z"/><path d="M12 16.5c3 0 4.5-2 4.5-4.5-3 0-4.5 2-4.5 4.5z"/><path d="M12 7c0-1.8.6-3.2 0-4.5-.6 1.3 0 2.7 0 4.5z"/>',
  coal: '<path d="M4.5 15.5 7.5 8l5.5-2.5 5.5 4 1 6.5-6.5 3.5z"/><path d="M7.5 8l3 5 8.5-3"/><path d="M10.5 13l1.5 6.5"/>',
  oil: '<path d="M12 3s6.5 7.2 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 10.2 12 3 12 3z"/><path d="M9 15a3 3 0 0 0 3 3"/>',
  copper: '<path d="M3.5 17 7 9h10l3.5 8z"/><path d="M3.5 17h17"/><path d="M7 9l1.5 8M17 9l-1.5 8"/>',
  people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.6 2.7-6.2 6-6.2s6 2.6 6 6.2"/><circle cx="17.2" cy="9" r="2.5"/><path d="M15.8 14.2c2.9.3 5.2 2.6 5.2 5.8"/>',
  thermo: '<path d="M10 13.6V5a2 2 0 0 1 4 0v8.6a4 4 0 1 1-4 0z"/><path d="M12 9v7.5"/>',
  storm: '<path d="M7 15.5a4.2 4.2 0 0 1 .4-8.4A5.4 5.4 0 0 1 17.6 8a3.8 3.8 0 0 1-.6 7.5"/><path d="m12.5 12-2.5 4.5h3.5L11 21"/>',
  trade: '<path d="M4 8.5h14.5l-3.5-3.5"/><path d="M20 15.5H5.5L9 19"/>',
  fund: '<path d="M5 19c0-8.3 6.2-14 15-14 0 8.8-5.7 15-14 15z"/><path d="M5 19 13 11"/>',
  chat: '<path d="M4.5 5h15a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H10l-5.5 4v-4h0a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>',
  scroll: '<path d="M8 4h10.5a2 2 0 0 1 2 2v1.5H16"/><path d="M8 4a2 2 0 0 0-2 2v12.5A1.5 1.5 0 0 1 4.5 20h11a2 2 0 0 0 2-2V6"/><path d="M9.5 9h5M9.5 12.5h5M9.5 16h3"/>',
  crown: '<path d="M3.5 18 2.5 8l5.5 4.5L12 5l4 7.5L21.5 8l-1 10z"/><path d="M4 21h16"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2 1-1.2 1.8v.5"/><path d="M12 17.2v.1"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  back: '<path d="M14.5 5 7.5 12l7 7"/>',
  air: '<path d="M3 8.5h11a2.8 2.8 0 1 0-2.8-2.8"/><path d="M3 12.5h15.5a2.8 2.8 0 1 1-2.8 2.8"/><path d="M3 16.5h7"/>',
  land: '<path d="M12 20.5v-8.5"/><path d="M12 12C12 8 9 6 5 6c0 4 3 6 7 6z"/><path d="M12 14.5c0-3.2 2.6-5.2 6.5-5.2 0 3.2-2.6 5.2-6.5 5.2z"/>',
  water: '<path d="M3 9c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M3 15c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/>',
  energy: '<path d="M13.5 3 5 13.5h6.2L10.5 21 19 10.5h-6.2z"/>',
  factory: '<path d="M3 20.5h18V9l-5.5 3.5V9L10 12.5V4H6v16.5"/><path d="M7.5 16.5h1.5M12 16.5h1.5M16.5 16.5H18"/>',
  shield: '<path d="M12 3 19 6v6c0 4.6-3 7.6-7 9-4-1.4-7-4.4-7-9V6z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.2a4.2 4.2 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  hourglass: '<path d="M7 3.5h10M7 20.5h10"/><path d="M8 3.5c0 4.5 8 5 8 8.5s-8 4-8 8.5M16 3.5c0 4.5-8 5-8 8.5s8 4 8 8.5"/>',
  skull: '<path d="M12 3.5c-4.4 0-7.5 3-7.5 7 0 2.4 1.1 4 2.8 5.1V19h9.4v-3.4c1.7-1.1 2.8-2.7 2.8-5.1 0-4-3.1-7-7.5-7z"/><circle cx="9.2" cy="11" r="1.6"/><circle cx="14.8" cy="11" r="1.6"/><path d="M10.5 19v1.5M13.5 19v1.5"/>',
  door: '<path d="M14 4h5v16h-5"/><path d="M10 8 6 12l4 4"/><path d="M6 12h10"/>',
  temple: '<path d="M3.5 20.5h17"/><path d="M5 10h14"/><path d="M12 3.5 20 10H4z"/><path d="M7 10v8M12 10v8M17 10v8"/><path d="M5 18h14"/>',
  scales: '<path d="M12 4v16M8 20h8M4.5 7.5h15"/><path d="m4.5 7.5-2.5 5.5a2.5 2.5 0 0 0 5 0zM19.5 7.5 17 13a2.5 2.5 0 0 0 5 0z"/>',
  eye: '<path d="M2.5 12s3.8-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.8 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  alert: '<path d="M12 3.5 21.5 20h-19z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  cap: '<path d="m2 9.5 10-5 10 5-10 5z"/><path d="M6 11.5V16c3.5 2.3 8.5 2.3 12 0v-4.5"/><path d="M22 9.5V15"/>',
  cross: '<path d="M9.5 3.5h5v6h6v5h-6v6h-5v-6h-6v-5h6z"/>',
  road: '<path d="M5 20.5 9 3.5M19 20.5 15 3.5"/><path d="M12 5v2.5M12 10.8v2.4M12 16.5V19"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  star: '<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  dots: '<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4.5h12l-2.5 4 2.5 4H5"/>',
  send: '<path d="M21 3 10 14"/><path d="m21 3-7 18-4-7-7-4z"/>',
  fire: '<path d="M12 21c-3.9 0-6.5-2.6-6.5-6.2 0-3.7 3-5.7 3.8-9.8 2.2 1.6 3.4 3.4 3.7 5.4 1-1 1.5-2.2 1.6-3.6 2.2 2 3.9 4.8 3.9 8 0 3.6-2.6 6.2-6.5 6.2z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z"/>',
};
P.food = P.agri;

export const RES_ICON = { gold: 'gold', agri: 'agri', coal: 'coal', oil: 'oil', copper: 'copper' };

export function icon(name, cls = '') {
  return `<svg class="ic ic-${name} ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.dots}</svg>`;
}
