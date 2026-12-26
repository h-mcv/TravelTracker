// Reads a photo or PDF of a ticket with Gemini and returns what is printed on it.

export class TicketError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const FIELDS = ['mode', 'number', 'date', 'fromCode', 'fromPlace', 'toCode', 'toPlace', 'depTime', 'arrTime', 'operator'];

const PROMPT = `This is a travel ticket, boarding pass or booking. List each separate journey leg printed on it, in order.
For each leg give:
mode: one of flight, train, bus, ferry, car.
number: the flight or service number without spaces, such as EI154. Empty if none. Never a booking reference, seat or gate.
date: departure date as YYYY-MM-DD. If no year is printed, give MM-DD only. Never guess a year.
fromCode, toCode: the 3 letter IATA airport codes for flights, otherwise empty.
fromPlace, toPlace: the airport, station, port or town as a place name that could be found on a map, with the country if clear.
depTime, arrTime: local times as HH:MM, 24 hour clock. Empty if not printed. Boarding time is not departure time.
operator: airline or company name.
Use an empty string for anything you cannot read. Do not include names, booking references or other personal details.
If this is not a travel ticket, return an empty list.`;

export async function readTicket(env, { data, type }) {
  if (!env.GEMINI_API_KEY) throw new TicketError('Ticket reading is not set up yet.', 503);
  if (!TYPES.includes(type) || typeof data !== 'string' || !data) throw new TicketError('Choose a photo or a PDF of the ticket.', 400);
  if (data.length > 6_000_000) throw new TicketError('That file is too big. Try a screenshot of it.', 413);
  const base = env.GEMINI_BASE || 'https://generativelanguage.googleapis.com';
  const model = env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const schema = { type: 'ARRAY', items: { type: 'OBJECT', required: FIELDS,
    properties: Object.fromEntries(FIELDS.map(f => [f, { type: 'STRING' }])) } };
  let res;
  try {
    res = await fetch(`${base}/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ parts: [{ inline_data: { mime_type: type, data } }, { text: PROMPT }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: schema } }),
      signal: AbortSignal.timeout(40000),
    });
  } catch {
    throw new TicketError('Reading the ticket took too long. Try again.', 502);
  }
  if (res.status === 429) throw new TicketError('The ticket reading allowance is used up for now. Try again later.', 429);
  if (!res.ok) {
    console.error('gemini', res.status, (await res.text()).slice(0, 500));
    throw new TicketError(`Ticket reading failed (error ${res.status}). Check the Gemini key.`, 502);
  }
  let legs;
  try {
    const reply = await res.json();
    legs = JSON.parse(reply.candidates[0].content.parts.map(p => p.text || '').join(''));
  } catch {
    throw new TicketError('The ticket could not be read. Try a clearer photo.', 422);
  }
  return (Array.isArray(legs) ? legs : []).slice(0, 6)
    .map(l => Object.fromEntries(FIELDS.map(f => [f, String(l?.[f] ?? '').slice(0, 100)])));
}
