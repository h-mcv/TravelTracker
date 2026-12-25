const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
let db={flights:[],home:null,key:'',seen:{}};
try{db={...db,...JSON.parse(localStorage.getItem('logbook'))}}catch(e){}
const save=()=>{try{localStorage.setItem('logbook',JSON.stringify(db))}catch(e){alert('Could not save on this device.')}};
const today=()=>new Date().toLocaleDateString('en-CA');
const country=c=>{try{return new Intl.DisplayNames(['en'],{type:'region'}).of(c)}catch(e){return c}};

const map=L.map('map',{worldCopyJump:true}).setView([40,0],2);
L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',{attribution:'© OpenStreetMap © CARTO. Flight data: AeroDataBox'}).addTo(map);
const layer=L.layerGroup().addTo(map);

const rad=d=>d*Math.PI/180;
function km(a,b){const h=Math.sin(rad(b.lat-a.lat)/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(rad(b.lon-a.lon)/2)**2;return 12742*Math.asin(Math.sqrt(h))}
// great circle points, longitude kept continuous across the date line
function arc(a,b){const d=km(a,b)/6371,out=[];let last=a.lon;
 const v=p=>[Math.cos(rad(p.lat))*Math.cos(rad(p.lon)),Math.cos(rad(p.lat))*Math.sin(rad(p.lon)),Math.sin(rad(p.lat))];
 const A=v(a),B=v(b);if(!d)return[[a.lat,a.lon]];
 for(let i=0;i<=64;i++){const t=i/64,x=Math.sin((1-t)*d)/Math.sin(d),y=Math.sin(t*d)/Math.sin(d),p=A.map((n,j)=>x*n+y*B[j]);
  let lon=Math.atan2(p[1],p[0])*180/Math.PI;while(lon-last>180)lon-=360;while(lon-last<-180)lon+=360;last=lon;
  out.push([Math.atan2(p[2],Math.hypot(p[0],p[1]))*180/Math.PI,lon])}return out}

const flown=prefix=>db.flights.filter(f=>f.date<=today()&&f.date.startsWith(prefix)).sort((a,b)=>a.date.localeCompare(b.date)||(a.dep||'').localeCompare(b.dep||''));
const prefix=()=>({month:today().slice(0,7),year:today().slice(0,4),life:''})[$('#period').value];
function stats(fs){const ends=fs.flatMap(f=>[f.from,f.to]),count=a=>Object.entries(a.reduce((o,k)=>(k&&(o[k]=(o[k]||0)+1),o),{})).sort((x,y)=>y[1]-x[1]);
 return{n:fs.length,km:Math.round(fs.reduce((s,f)=>s+km(f.from,f.to),0)),hours:Math.round(fs.reduce((s,f)=>s+(f.mins||0),0)/60),
 countries:[...new Set(ends.map(e=>e.cc).filter(Boolean))],airports:count(ends.map(e=>e.code)),airlines:count(fs.map(f=>f.airline)),
 longest:fs.slice().sort((a,b)=>km(b.from,b.to)-km(a.from,a.to))[0]}}
const route=f=>f.from.code+' to '+f.to.code;

function draw(fs){layer.clearLayers();const color=getComputedStyle(document.body).getPropertyValue('--go').trim();
 fs.forEach(f=>{L.polyline(arc(f.from,f.to),{color,weight:2}).bindPopup(esc(`${f.number} · ${route(f)} · ${f.date}`)).addTo(layer);
  [f.from,f.to].forEach(p=>L.circleMarker([p.lat,p.lon],{radius:3,color}).bindTooltip(esc(p.city||p.code)).addTo(layer))});
 if(db.home)L.circleMarker([db.home.lat,db.home.lon],{radius:8,color,fillOpacity:1}).bindTooltip('Home: '+esc(db.home.name)).addTo(layer)}
function fit(fs){const pts=fs.flatMap(f=>arc(f.from,f.to));if(pts.length)map.fitBounds(pts,{padding:[25,25]});else if(db.home)map.setView([db.home.lat,db.home.lon],4)}

function render(){const fs=flown(prefix()),s=stats(fs);draw(fs);fit(fs);
 $('#stats').innerHTML=[[s.n,'flights'],[s.km.toLocaleString(),'km'],[s.hours,'hours in the air'],[s.countries.length,'countries'],[s.airports.length,'airports'],[(s.km/40075).toFixed(2),'times round Earth']].map(([v,l])=>`<div><b>${v}</b><small>${l}</small></div>`).join('');
 const rows=[...db.flights].filter(f=>f.date.startsWith(prefix())).sort((a,b)=>b.date.localeCompare(a.date));
 $('#list').innerHTML=rows.map(f=>`<li><span>${esc(route(f))}<br><small>${esc(f.number)}, ${f.date}${f.date>today()?', upcoming':''}</small></span><button data-del="${f.id}" aria-label="Delete">×</button></li>`).join('')||'<li>No flights here yet. Tap + to add one.</li>'}
$('#period').onchange=render;
$('#list').onclick=e=>{const id=e.target.dataset.del;if(id&&confirm('Delete this flight?')){db.flights=db.flights.filter(f=>f.id!=id);save();render()}};

let stop=0;
$('#replay').onclick=async()=>{const run=++stop,fs=flown(prefix()),color=getComputedStyle(document.body).getPropertyValue('--go').trim();layer.clearLayers();
 for(const f of fs){const pts=arc(f.from,f.to);map.flyToBounds(pts,{padding:[40,40],duration:.8});await new Promise(r=>setTimeout(r,900));if(run!=stop)return;
  const line=L.polyline([],{color,weight:3}).addTo(layer),dot=L.circleMarker(pts[0],{radius:7,color,fillOpacity:1}).bindTooltip(esc(route(f)+', '+f.date),{permanent:true}).addTo(layer);
  for(const p of pts){line.addLatLng(p);dot.setLatLng(p);await new Promise(r=>setTimeout(r,28));if(run!=stop)return}layer.removeLayer(dot)}
 fit(fs)};

function wrapped(pre,title){const s=stats(flown(pre));if(!s.n)return alert('No flights for '+title+' yet.');
 const far=db.home&&flown(pre).flatMap(f=>[f.from,f.to]).sort((a,b)=>km(db.home,b)-km(db.home,a))[0];
 const cards=[[title,'Your flights, wrapped','Tap to start'],['You flew',s.n+(s.n>1?' flights':' flight'),s.hours+' hours in the air'],['Distance',s.km.toLocaleString()+' km',(s.km/40075).toFixed(2)+' times round the Earth'],
  ['Countries',s.countries.length,s.countries.map(country).join(', ')],['Longest flight',route(s.longest),Math.round(km(s.longest.from,s.longest.to)).toLocaleString()+' km'],
  ['Top airport',s.airports[0][0],s.airports[0][1]+' visits'],s.airlines[0]&&['Top airline',s.airlines[0][0],s.airlines[0][1]+' flights'],far&&['Furthest from home',far.city||far.code,Math.round(km(db.home,far)).toLocaleString()+' km away']].filter(Boolean);
 let i=0;const el=$('#story'),show=()=>{const c=cards[i];el.innerHTML=`<p>${esc(c[0])}</p><h1>${esc(c[1])}</h1><p>${esc(c[2])}</p>`};
 el.hidden=false;show();el.onclick=()=>{if(++i<cards.length)show();else el.hidden=true}}
const monthName=p=>new Date(p+'-15').toLocaleDateString('en-IE',{month:'long',year:'numeric'});
$('#wm').onclick=()=>{const p=today().slice(0,7);wrapped(p,monthName(p))};
$('#wy').onclick=()=>{const y=today().slice(0,4);wrapped(y,y)};
// show the finished month (and in January, the finished year) once
function auto(){const d=new Date();d.setDate(0);const m=d.toLocaleDateString('en-CA').slice(0,7),y=m.slice(0,4);
 const isYear=m.endsWith('-12'),p=isYear?y:m;if(db.seen[p]||!flown(p).length)return;db.seen[p]=1;save();wrapped(p,isYear?y:monthName(m))}

const dlg=$('#dlg');
function open(html){dlg.innerHTML=html+'<p id="msg" role="status"></p><button onclick="dlg.close()">Close</button>';if(!dlg.open)dlg.showModal()}
const msg=t=>$('#msg').textContent=t;
async function api(path){if(!db.key)throw Error('Add your API key in Settings first.');
 const r=await fetch('https://aerodatabox.p.rapidapi.com/'+path,{headers:{'X-RapidAPI-Key':db.key,'X-RapidAPI-Host':'aerodatabox.p.rapidapi.com'}});
 if(r.status==204||r.status==404)throw Error('Nothing found. Check it, or enter the airports yourself.');
 if(!r.ok)throw Error('Lookup failed (error '+r.status+'). Check your key and plan.');return r.json()}
const airport=a=>({code:a.iata||a.icao,city:a.municipalityName||a.name,cc:a.countryCode,lat:a.location?.lat,lon:a.location?.lon});
const utc=t=>t?.utc?Date.parse(t.utc.replace(' ','T')):NaN;

$('#plus').onclick=()=>{open('<h2>Add a flight</h2><input id="num" placeholder="Flight number, e.g. EI154" autocapitalize="characters"><input id="date" type="date" aria-label="Departure date"><button class="main" id="find">Find flight</button> <button id="manual">Enter airports myself</button>');
 const read=()=>{const number=$('#num').value.replace(/\s/g,'').toUpperCase(),date=$('#date').value;if(!number||!date)throw Error('Enter a flight number and date.');return{number,date}};
 $('#find').onclick=async()=>{try{const q=read();msg('Searching…');
   const list=await api(`flights/number/${encodeURIComponent(q.number)}/${q.date}?dateLocalRole=Departure`);
   const found=list.map(x=>{const mins=Math.round((utc(x.arrival.scheduledTime)-utc(x.departure.scheduledTime))/60000);
    return{...q,from:airport(x.departure.airport),to:airport(x.arrival.airport),airline:x.airline?.name,mins:mins>0?mins:0,dep:x.departure.scheduledTime?.utc}}).filter(f=>f.from.lat!=null&&f.to.lat!=null);
   if(!found.length)throw Error('No complete route found. Enter the airports yourself.');confirmList(found)}catch(e){msg(e.message)}};
 $('#manual').onclick=()=>{try{const q=read();open('<h2>Airports</h2><input id="a" placeholder="From (3-letter code, e.g. DUB)"><input id="b" placeholder="To (e.g. LHR)"><button class="main" id="go">Find airports</button>');
   $('#go').onclick=async()=>{try{msg('Searching…');const get=async id=>airport(await api('airports/iata/'+encodeURIComponent($(id).value.trim().toUpperCase())));
     const from=await get('#a');await new Promise(r=>setTimeout(r,1100));const to=await get('#b');
     confirmList([{...q,from,to,mins:Math.round(km(from,to)/800*60+30)}])}catch(e){msg(e.message)}}}catch(e){msg(e.message)}}};
function confirmList(found){open('<h2>Is this right?</h2>'+found.map((f,i)=>`<p>${esc(f.from.city)} (${esc(f.from.code)}) to ${esc(f.to.city)} (${esc(f.to.code)})<br><small>${esc(f.airline)} ${esc(f.number)}, ${f.date}</small></p><button class="main" data-i="${i}">Yes, add it</button>`).join(''));
 dlg.querySelectorAll('[data-i]').forEach(b=>b.onclick=()=>{const f=found[b.dataset.i];
  if(db.flights.some(x=>x.number==f.number&&x.date==f.date&&x.from.code==f.from.code))return msg('You already added this flight.');
  db.flights.push({...f,id:Date.now()});save();dlg.close();render()})}

$('#set').onclick=()=>{open(`<h2>Settings</h2><input id="home" placeholder="Home city" value="${esc(db.home?.name)}"><input id="key" type="password" placeholder="AeroDataBox RapidAPI key" value="${esc(db.key)}"><button class="main" id="ok">Save</button><p><button id="exp">Copy backup</button> <button id="imp">Restore backup</button></p><input id="blob" placeholder="Paste backup here to restore">`);
 $('#ok').onclick=async()=>{db.key=$('#key').value.trim();const n=$('#home').value.trim();save();
  if(n&&n!=db.home?.name){try{const r=await(await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&name='+encodeURIComponent(n))).json(),c=r.results[0];db.home={name:c.name,lat:c.latitude,lon:c.longitude};save()}catch(e){return msg('City not found. Try another spelling.')}}
  dlg.close();render()};
 $('#exp').onclick=()=>navigator.clipboard.writeText(JSON.stringify({...db,key:''})).then(()=>msg('Copied. Paste it into Notes.'),()=>msg('Copy was blocked.'));
 $('#imp').onclick=()=>{try{const d=JSON.parse($('#blob').value);if(!Array.isArray(d.flights))throw 0;db={...db,...d,key:db.key};save();dlg.close();render()}catch(e){msg('That is not a valid backup.')}}};
render();auto();
