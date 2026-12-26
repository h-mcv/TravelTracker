// The 195 countries (UN members and the two observers), and the territories people also visit.
const list = s => s.split(' ');

export const CONTINENTS = [
  ['Africa', list('DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU MA MZ NA NE NG RW ST SN SC SL SO ZA SS SD TZ TG TN UG ZM ZW'), list('RE YT EH SH')],
  ['Asia', list('AF AM AZ BH BD BT BN KH CN CY GE IN ID IR IQ IL JP JO KZ KW KG LA LB MY MV MN MM NP KP OM PK PS PH QA SA SG KR LK SY TJ TH TL TR TM AE UZ VN YE'), list('TW HK MO')],
  ['Europe', list('AL AD AT BY BE BA BG HR CZ DK EE FI FR DE GR HU IS IE IT LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SE CH UA GB VA'), list('XK FO GI IM JE GG')],
  ['North America', list('AG BS BB BZ CA CR CU DM DO SV GD GT HT HN JM MX NI PA KN LC VC TT US'), list('PR VI VG BM KY AW CW SX BQ MQ GP GL TC AI BL MF MS PM')],
  ['South America', list('AR BO BR CL CO EC GY PY PE SR UY VE'), list('GF FK')],
  ['Oceania', list('AU FJ KI MH FM NR NZ PW PG WS SB TO TV VU'), list('PF NC GU MP CK AS NU')],
  ['Antarctica', [], list('AQ')],
].map(([name, countries, territories]) => ({ name, countries, territories }));

export const TOTAL = CONTINENTS.reduce((n, c) => n + c.countries.length, 0);

export function worldStats(codes) {
  const set = new Set(codes);
  const continents = CONTINENTS.map(c => ({
    name: c.name,
    been: c.countries.filter(x => set.has(x)).length,
    of: c.countries.length,
    visited: [...c.countries, ...c.territories].some(x => set.has(x)),
  }));
  const countries = continents.reduce((n, c) => n + c.been, 0);
  return { countries, percent: Math.round(countries / TOTAL * 1000) / 10, continents,
    seen: continents.filter(c => c.visited).length };
}
