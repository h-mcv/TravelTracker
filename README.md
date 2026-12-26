# Flightlog

A personal flight log that installs on the iPhone home screen: map, stats by month, year and
lifetime, connections, replay and wrapped.

## Try it first (no accounts needed)

    npm install
    npm run dev

Open http://localhost:8787/?demo

## Put it online (free tiers)

You need Node 22 or newer, and:

1. A Cloudflare account: https://dash.cloudflare.com/sign-up
2. An AeroDataBox key on the free Basic plan, from RapidAPI or API.Market
3. A Google account, for the sign-in client (the script walks you through it)

Then:

    npm install
    npm run setup

After changing any code, run `npm run deploy`.

## Good to know

- **Lookups reach back about one year.** Older flights are added by hand (two airports and a date).
- **Allowance:** a lookup costs 2 AeroDataBox units; the RapidAPI Basic plan has 400 a month,
  so about 200 lookups, shared by everyone who uses your app. Each person is capped at 20 a day.
- **Accounts:** people sign in with Google, or with an email and password. Emails are not
  checked and there is no password reset.
- **Ticket reading** needs a Gemini API key from https://aistudio.google.com/apikey, saved with
  `npx wrangler secret put GEMINI_API_KEY`. Each person is capped at 20 tickets a day. Google's free
  tier may use what is sent to improve its products, and tickets show names and booking codes.
- **Other transport:** distances and times for drives, buses, trains and ferries are estimates.
- **Who with:** add people and groups in Settings, then tag trips and countries. No tags means solo.
  A country can have a different set of people for each time you went.
- **Friends:** swap friend codes on the Friends page to get leaderboards. Friends see totals only.
- **Offline:** the app and your trips are kept on the phone. Trips typed in offline sync later.
- **Set the allowed emails** during setup, or anyone who finds the address can use your allowance.
- **Free plan terms:** non-commercial use, with a visible credit to AeroDataBox (already in the app).
- **Connections:** the layover country is not counted as visited. There is a switch in Settings.
- **Times:** flights added by hand show an estimated duration from the distance.

## Layout

    public/          the app (plain JavaScript, no framework)
    public/js/logic.js   connection, country and stats rules, shared with the server
    src/             server: Google sign-in, storage, flight lookup
    schema.sql       database tables
    test/            run with: npm test

Airport data: OurAirports (public domain). Map: world-atlas / Natural Earth.

## Journeys, delays and cancellations

**+** builds a journey leg by leg, mixing flights, drives, trains and ferries. It counts as one trip: only where it starts and ends is counted as visited (unless layover countries are switched on), and waits between legs count towards travel time when both legs have times. **Finish somewhere else** changes the destination for a taxi or short drive without adding a leg.

On the day, the travel page shows the next leg: tap it, then tap how late it is, **Cancelled** or **Turned back**. (Any journey can also be opened from **Trips**.) You are only asked whether you still make the next leg when the times cannot settle it. If there is then a hole in the plan, it asks how you are getting across it: usually just the new departure time or flight number. The original plan is kept, and lateness is worked out from the arrival times. Replay shows a turned-back leg going halfway, hitting an X and bouncing back.
