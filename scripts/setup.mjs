// One command to put Flightlog online:  npm run setup
// Safe to run again, for example to change a key or the allowed emails.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

process.chdir(new URL('..', import.meta.url).pathname);

function wrangler(args, { capture = false, input } = {}) {
  const stdio = [input === undefined ? 'inherit' : 'pipe', capture ? 'pipe' : 'inherit', 'inherit'];
  const result = spawnSync('npx', ['wrangler', ...args], { stdio, input, encoding: 'utf8' });
  if (result.status !== 0) {
    console.error(`\nStopped: "wrangler ${args.join(' ')}" failed. Fix the message above, then run npm run setup again.`);
    process.exit(1);
  }
  return result.stdout;
}

let muted = false;
const output = new Writable({ write(chunk, _enc, done) { if (!muted) process.stdout.write(chunk); done(); } });
const rl = createInterface({ input: process.stdin, output, terminal: !!process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
async function ask(question, { secret = false } = {}) {
  process.stdout.write(question);
  muted = secret;
  const { value = '' } = await lines.next();
  muted = false;
  if (secret) process.stdout.write('\n');
  return value.trim();
}
const step = title => console.log(`\n=== ${title}`);

step('1/5  Signing in to Cloudflare (a browser window may open)');
wrangler(['login']);

step('2/5  Database');
const find = () => JSON.parse(wrangler(['d1', 'list', '--json'], { capture: true })).find(d => d.name === 'flightlog');
let db = find();
if (!db) { wrangler(['d1', 'create', 'flightlog'], { capture: true }); db = find(); }
if (!db) { console.error('Could not create the database.'); process.exit(1); }
const config = readFileSync('wrangler.jsonc', 'utf8').replace(/"database_id": "[^"]*"/, `"database_id": "${db.uuid}"`);
writeFileSync('wrangler.jsonc', config);
wrangler(['d1', 'execute', 'flightlog', '--remote', '--yes', '--file=schema.sql']);

step('3/5  Putting the app online');
wrangler(['deploy']);
let address = '';
while (!/^https:\/\/[^/]+$/.test(address)) {
  address = (await ask('\nPaste the https://… address printed just above: ')).replace(/\/+$/, '');
}

step('4/5  Google sign-in');
console.log(`In https://console.cloud.google.com :
  1. Make a project, then open "Google Auth Platform" and fill in the app name and your email.
  2. Audience: External, then "Publish app".
  3. Clients > Create client > Web application.
  4. Under "Authorised redirect URIs" add exactly:
       ${address}/auth/callback
  5. Keep the client ID and client secret for the next two questions.`);

step('5/5  Keys (press Return to keep what is already saved; secrets stay hidden as you paste)');
const save = (name, value) => { if (value) wrangler(['secret', 'put', name], { input: value }); };
const clientId = await ask('Google client ID: ');
const clientSecret = await ask('Google client secret: ', { secret: true });
const emails = await ask('Google emails allowed to sign in, comma separated (blank = no change; anyone if never set): ');
const provider = (await ask('Where is your AeroDataBox key from, rapidapi or apimarket? ')).toLowerCase().replace(/[^a-z]/g, '');
const key = await ask('AeroDataBox key: ', { secret: true });
rl.close();
save('GOOGLE_CLIENT_ID', clientId);
save('GOOGLE_CLIENT_SECRET', clientSecret);
save('ALLOWED_EMAILS', emails);
if (provider) save('AERODATABOX_PROVIDER', provider.includes('market') ? 'apimarket' : 'rapidapi');
save('AERODATABOX_KEY', key);

console.log(`\nDone. On your iPhone open ${address} in Safari, tap Share > Add to Home Screen,
then open the new icon and sign in there.`);
