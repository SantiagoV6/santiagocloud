"use strict";
const $ = id => document.getElementById(id);
const layers = {
  temperature_2m:{name:"Temperature",unit:"°F",source:"weather",bins:[[60,"< 60°F","#3a99e5"],[76,"60–<76°F","#47ca9a"],[90,"76–<90°F","#f4bb5b"],[Infinity,"90°F+","#ec755c"]]},
  relative_humidity_2m:{name:"Humidity",unit:"%",source:"weather",bins:[[30,"< 30%","#e6ac63"],[60,"30–<60%","#64bdc4"],[80,"60–<80%","#448bdb"],[Infinity,"80%+","#a29af4"]]},
  wind_speed_10m:{name:"Wind speed",unit:" mph",source:"weather",bins:[[10,"< 10 mph","#42c4a7"],[20,"10–<20 mph","#6aaff5"],[35,"20–<35 mph","#ffc16e"],[Infinity,"35+ mph","#f47b87"]]},
  precipitation:{name:"Precipitation",unit:" in",source:"weather",bins:[[0.00001,"0 in","#64748b"],[0.05,"< 0.05 in","#64d8c1"],[0.25,"0.05–<0.25 in","#499bf0"],[Infinity,"0.25+ in","#af8af8"]]},
  snowfall:{name:"Snowfall",unit:" in",source:"weather",bins:[[0.00001,"0 in","#64748b"],[0.25,"<0.25 in","#b6daf5"],[1,"<1 in","#6bb8f7"],[Infinity,"1+ in","#377fdb"]]},
  snow_depth:{name:"Snow Depth",unit:" ft",source:"weather",bins:[[0.00001,"0 ft","#64748b"],[1,"<1 ft","#b6daf5"],[3,"<3 ft","#6bb8f7"],[Infinity,"3+ ft","#377fdb"]]},
  us_aqi:{name:"US AQI",unit:"",source:"air",bins:[[51,"0–50 · Good","#48c98d"],[101,"51–100 · Moderate","#efcf68"],[151,"101–150 · Sensitive","#f49c5b"],[201,"151–200 · Unhealthy","#ed706e"],[301,"201–300 · Very unhealthy","#b38ae8"],[Infinity,"301+ · Hazardous","#a95075"]]}
};
let countyGeo, selected = "06067", active = "temperature_2m", snapshot = null, snapshotRaw = "", map, polygons, bounds, lastError = false, pending = false;
const geometry = new Map();
const number = x => typeof x === "number" && Number.isFinite(x);
const val = (id,key) => snapshot?.sources[layers[key].source]?.data?.[id]?.[key];
const color = (value,key=active) => number(value) ? (layers[key].bins.find(b=>displayValue(value,key)<b[0])?.[2] || "#52657b") : "#52657b";
const displayValue = (v,key) => ["precipitation","snowfall","snow_depth"].includes(key) ? Number(v.toFixed(3)) : Math.round(v);
const fmt = (v,key=active) => number(v) ? (["precipitation","snowfall","snow_depth"].includes(key) ? v.toFixed(3) : String(Math.round(v)))+layers[key].unit : "—";
const node = (tag,cls,content) => { const el=document.createElement(tag); if(cls)el.className=cls;if(content!==undefined)el.textContent=content;return el; };
const fmtTime = value => {if(!value)return "Not received"; const d=new Date(value); return isNaN(d)?"Unknown":new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(d);};
const modelTime = value => value ? fmtTime(value.endsWith("Z")?value:value+"Z") : "Not received";
const avg = values => values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
const source = name => snapshot?.sources?.[name] || {status:"loading",updated:null,data:name==="alerts"?[]:{}};
const weatherCodes = {
  0:["☀","Clear sky"], 1:["🌤","Mainly clear"], 2:["⛅","Partly cloudy"], 3:["☁","Overcast"],
  45:["≋","Fog"], 48:["≋","Depositing rime fog"],
  51:["☂","Light drizzle"], 53:["☂","Moderate drizzle"], 55:["☂","Dense drizzle"],
  56:["❄","Light freezing drizzle"], 57:["❄","Dense freezing drizzle"],
  61:["☂","Slight rain"], 63:["☂","Moderate rain"], 65:["☂","Heavy rain"],
  66:["❄","Light freezing rain"], 67:["❄","Heavy freezing rain"],
  71:["❄","Slight snowfall"], 73:["❄","Moderate snowfall"], 75:["❄","Heavy snowfall"],
  77:["❄","Snow grains"], 80:["☂","Slight rain showers"], 81:["☂","Moderate rain showers"],
  82:["☂","Violent rain showers"], 85:["❄","Slight snow showers"], 86:["❄","Heavy snow showers"],
  95:["⚡","Thunderstorm"], 96:["⚡","Thunderstorm with slight hail"], 99:["⚡","Thunderstorm with heavy hail"]
};
function conditions(code){
  return number(code) && weatherCodes[code] || ["—","Conditions unavailable"];
}

const pacificDate = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Los_Angeles"});
function fresh(value,minutes,now){
  const age=now-Date.parse(value);
  return age>=-900000 && age<minutes*60000;
}
function applyFreshness(data,now){
  const feeds=data.sources;
  const alerts=feeds.alerts;
  alerts.data=alerts.data.filter(a=>Date.parse(a.expires)>now);
  if(alerts.updated && !fresh(alerts.updated,10,now)) alerts.status="stale";
  for(const name of ["weather","air"]){
    const feed=feeds[name], limit=name==="weather"?60:90;
    let expired=0;
    for(const row of Object.values(feed.data)){
      if(!fresh(row.model_at,limit,now)){
        for(const [key,layer] of Object.entries(layers)) if(layer.source===name) delete row[key];
        delete row.weather_code;
        row.expired=true;
        expired++;
      }
      if(row.daily && (!fresh(row.forecast_at,180,now) || row.daily.time?.[0]!==pacificDate.format(now))){
        delete row.daily;
        row.forecast_cached=true;
        if(feed.status==="ok") feed.status="partial";
      }
    }
    if(expired) feed.status=expired===Object.keys(feed.data).length?"stale":"partial";
  }
  return data;
}
function rowStatus(row,feed){
  if(row.expired || row.cached || feed.status==="stale") return "stale";
  return row.received?"ok":feed.status==="loading"?"loading":"unavailable";
}
function style(f){
  const current=f.id===selected;
  return {color:current?"#e8f7ff":"#0b2536",weight:current?2.8:1.1,fillColor:color(val(f.id,active)),fillOpacity:current?0.88:0.75,opacity:1};
}
function tip(f){
  const div=node("div","");
  div.append(node("strong","",f.properties.name+" County"),node("div","",layers[active].name+": "+fmt(val(f.id,active))));
  return div;
}
function selectCounty(id,zoom=false){
  if(!geometry.has(id)) return;
  selected=id;
  $("county-select").value=id;
  renderPolygons();
  renderCounty();
  renderList();
  if(zoom) map.fitBounds(geometry.get(id).getBounds(),{padding:[45,45],maxZoom:9});
}
function initMap(){
  map=L.map("map",{zoomSnap:0.25,zoomControl:true,scrollWheelZoom:false,attributionControl:true});
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map);
  polygons=L.geoJSON(countyGeo,{style,onEachFeature:(f,p)=>{
    geometry.set(f.id,p);
    p.bindTooltip(()=>tip(f),{sticky:true});
    if(p.options) p.options.interactive=true;
    p.on("click",()=>selectCounty(f.id));
    p.on("mouseover",()=>p.setStyle({weight:2.6,color:"#d8efff",fillOpacity:.9}));
    p.on("mouseout",()=>p.setStyle(style(f)));
  }}).addTo(map);
  bounds=polygons.getBounds();
  map.fitBounds(bounds,{padding:[22,22]});
  $("reset-map").addEventListener("click",()=>map.fitBounds(bounds,{padding:[22,22]}));
  const selector=$("county-select"); selector.replaceChildren();
  for(const f of countyGeo.features){
    const option=node("option","",f.properties.name+" County"); option.value=f.id;selector.append(option);
  }
  selector.value=selected;selector.addEventListener("change",()=>selectCounty(selector.value,true));
  document.querySelectorAll("[data-layer]").forEach(b=>b.addEventListener("click",()=>{
    active=b.dataset.layer;
    document.querySelectorAll("[data-layer]").forEach(x=>{x.classList.toggle("active",x===b);x.setAttribute("aria-pressed",String(x===b));});
    renderPolygons();renderLegend();renderList();renderCoverage();
  }));
}
function renderPolygons(){
  if(!polygons) return;
  polygons.setStyle(style);
  geometry.get(selected)?.bringToFront();
}
function renderLegend(){
  const config=layers[active],el=$("legend");el.replaceChildren(node("strong","",config.name.toUpperCase()));
  for(const [limit,label,c] of [...config.bins,[Infinity,"Unavailable","#52657b"]]){
    const row=node("div","legend-row");const swatch=node("span","swatch");swatch.style.backgroundColor=c;row.append(swatch,node("span","",label));el.append(row);
  }
}
function renderCoverage(){
  const s=source(layers[active].source),count=countyGeo.features.filter(f=>number(val(f.id,active))).length;
  $("coverage").textContent=count+" / 58 counties · "+(lastError?"Connection lost; cached data":s.status==="ok"?"Updated "+fmtTime(s.updated):s.status==="partial"?"Partial · check county timestamps":s.status==="stale"?"Stale · "+fmtTime(s.updated):s.status==="loading"?"Retrieving data…":"Feed unavailable");
  $("map-source").textContent=active==="us_aqi"?"Open-Meteo / CAMS":"Open-Meteo";
}
function renderStats(){
  const temps=countyGeo.features.map(f=>val(f.id,"temperature_2m")).filter(number),humidity=countyGeo.features.map(f=>val(f.id,"relative_humidity_2m")).filter(number);
  const winds=countyGeo.features.map(f=>({name:f.properties.name,value:val(f.id,"wind_speed_10m")})).filter(x=>number(x.value)).sort((a,b)=>b.value-a.value);
  $("avg-temp").textContent=fmt(avg(temps),"temperature_2m");
  $("temp-range").textContent=temps.length?"Range "+Math.round(Math.min(...temps))+"–"+Math.round(Math.max(...temps))+"°F":"County sample average";
  $("avg-humidity").textContent=fmt(avg(humidity),"relative_humidity_2m");
  $("max-wind").textContent=fmt(winds[0]?.value,"wind_speed_10m"); $("wind-county").textContent=winds[0]?winds[0].name+" County":"Highest county sample";
  const alerts=source("alerts");
  $("alert-count").textContent=alerts.status==="ok"&&!lastError?alerts.data.length:"—";
  $("alert-summary").textContent=alerts.status==="stale"?"Stale NWS data":alerts.status==="unavailable"?"NWS unavailable":lastError?"Cached NWS data":"National Weather Service";
}
const dayLabel = new Intl.DateTimeFormat("en-US", {
  weekday:"short", month:"short", day:"numeric", timeZone:"UTC"
});
function validWeek(daily){
  if(!Array.isArray(daily?.time)||daily.time.length!==7) return false;
  const first=Date.parse(daily.time[0]);
  return Number.isFinite(first) && daily.time.every((date,i)=>{
    const day=new Date(first+i*86400000);
    return Number.isFinite(day.getTime()) && day.toISOString().slice(0,10)===date;
  });
}
function renderForecast(daily,status){
  const panel=$("forecast");
  const header=node("div","list-header");
  header.append(node("h3","","7-day forecast"),node("span","","High / Low · °F"));
  panel.replaceChildren(header);
  if(!validWeek(daily)){
    panel.append(node("p","",status==="loading"?"Loading forecast…":"Forecast unavailable"));
    return;
  }
  if(status==="stale") panel.append(node("p","forecast-note","Cached forecast · updates delayed"));
  const degrees=v=>number(v)?Math.round(v)+"°":"—";
  for(const [i,date] of daily.time.slice(0,7).entries()){
    const row=node("div","forecast-day");
    const [icon,description]=conditions(daily.weather_code?.[i]);
    const symbol=node("span","symbol",icon);
    symbol.title=description;
    symbol.setAttribute("role","img");
    symbol.setAttribute("aria-label",description);
    const chance=daily.precipitation_probability_max?.[i];
    const rain=node("span","chance",number(chance)?chance+"%":"—");
    rain.title="Maximum precipitation probability";
    row.append(node("time","",dayLabel.format(new Date(date+"T00:00:00Z"))),
      symbol,rain,node("strong","",degrees(daily.temperature_2m_max?.[i])),
      node("span","low",degrees(daily.temperature_2m_min?.[i])));
    panel.append(row);
  }
  panel.append(node("p","forecast-note","% = peak precipitation chance · Pacific time"));
}
function renderCounty(){
  const f=countyGeo.features.find(x=>x.id===selected); if(!f)return;
  const el=$("county-detail"),w=source("weather"),a=source("air"), c=w.data[selected]||{}, aq=a.data[selected]||{};
  el.replaceChildren(node("div","county-name",f.properties.name+" County"),node("p","",f.properties.lat.toFixed(3)+"° N · "+Math.abs(f.properties.lon).toFixed(3)+"° W"));
  try{
    renderForecast(c.daily,lastError||c.cached||c.forecast_cached||w.status==="stale"?"stale":w.status);
  }catch(error){
    console.warn("Invalid forecast",error);
    $("forecast").replaceChildren(node("p","","Forecast unavailable"));
  }
  const condition=node("div","conditions"),[icon,description]=conditions(c.weather_code);
  condition.append(node("div","cond-icon",icon),node("div","temp-big",fmt(c.temperature_2m,"temperature_2m")),node("div","cond-text",description));el.append(condition);
  const grid=node("div","county-grid");
  for(const [label,key] of [["Humidity","relative_humidity_2m"],["Wind","wind_speed_10m"],["Precipitation","precipitation"],["Snowfall","snowfall"],["Snow Depth","snow_depth"],["US AQI","us_aqi"]]){
    const cell=node("div","county-metric"), v=val(selected,key),value=node("strong","",fmt(v,key));
    if(key==="us_aqi"&&number(v))value.style.color=color(v,key);
    cell.append(node("span","",label),value);grid.append(cell);
  }
  el.append(grid,node("div","data-label","Weather model time: "+(c.time ? c.time.replace("T"," ")+" PT" : "Not received")+" · "+rowStatus(c,w)+(lastError?" · cached":"")+" / "+(c.interval?Math.round(c.interval/60)+" min precipitation interval":"precipitation interval unavailable")),node("div","data-label","AQI model time: "+modelTime(aq.time)+" · "+rowStatus(aq,a)));
}
function renderList(){
  const el=$("county-list"),scroll=el.scrollTop;el.replaceChildren();$("list-unit").textContent=layers[active].name;
  for(const f of countyGeo.features){
    const row=node("button","county-row"+(f.id===selected?" selected":""));row.type="button";row.setAttribute("aria-pressed",String(f.id===selected));
    const swatch=node("span","swatch");swatch.style.backgroundColor=color(val(f.id,active));
    const feed=source(layers[active].source);
    const stale=rowStatus(feed.data[f.id]||{},feed)==="stale";
    row.append(swatch,node("span","",f.properties.name+(stale?" · stale":"")),node("span","reading",fmt(val(f.id,active))));
    row.addEventListener("click",()=>selectCounty(f.id,true));el.append(row);
  }
  el.scrollTop=scroll;
}
function renderAlerts(){
  const el=$("alert-list"),s=source("alerts");
  const opened=new Set(Array.from(el.querySelectorAll("details[open]"),d=>d.dataset.id));
  el.replaceChildren();
  if(!s.updated){el.append(node("p","",s.status==="loading"?"Retrieving alerts…":"Alert feed unavailable. Check weather.gov directly."));return;}
  if(s.status!=="ok"||lastError)el.append(node("p","","Showing cached alerts from "+fmtTime(s.updated)+". Check official NWS updates."));
  if(s.data.length===0){el.append(node("p","",s.status==="ok"&&!lastError?"No active alerts returned as of "+fmtTime(s.updated)+".":"The cached feed contains no alerts."));return;}
  for(const a of s.data){
    const d=node("details","alert-item"),sum=node("summary","");
    d.dataset.id=a.id||[a.event,a.sent,a.areaDesc].join("|");
    d.open=opened.has(d.dataset.id);
    const sev=String(a.severity||"Unknown");
    sum.append(node("span","severity "+(sev==="Severe"?"severe":sev==="Extreme"?"extreme":""),sev),node("strong","",a.event||"Weather alert"),node("span","alert-area",a.areaDesc||""));d.append(sum);
    if(a.headline)d.append(node("p","",a.headline));
    if(a.expires)d.append(node("p","","Expires: "+fmtTime(a.expires)));
    if(a.description)d.append(node("p","",a.description));
    if(a.instruction)d.append(node("p","",a.instruction));
    el.append(d);
  }
}
function renderStatus(){
 const el=$("connection"),statuses=["weather","air","alerts"].map(k=>source(k).status);
 const status=lastError?"offline":statuses.every(s=>s==="ok")?"":statuses.every(s=>s==="loading")?"loading":"degraded";
 el.className="status "+status;el.replaceChildren(node("i",""),document.createTextNode(lastError?"Connection lost":status==="loading"?"Connecting":status==="degraded"?"Partial data":"Live feeds"));
}
function render(){
 renderStatus();renderStats();renderPolygons();renderLegend();renderCoverage();renderCounty();renderList();renderAlerts();
}
let displayRaw="";
function updateDisplay(){
  if(snapshotRaw){
    const next=applyFreshness(JSON.parse(snapshotRaw),Date.now());
    const key=JSON.stringify(next)+lastError;
    if(key===displayRaw)return;
    snapshot=next;
    displayRaw=key;
  }
  render();
}
async function load(force=false){
 if(pending)return;
 pending=true;
 $("refresh").disabled=true;
 try{
   await refreshFeeds(countyGeo.features,force,sources=>{
     snapshotRaw=JSON.stringify({sources});
     lastError=Object.values(sources).every(s=>["unavailable","stale"].includes(s.status));
     updateDisplay();
   });
 }finally{
   pending=false;
   $("refresh").disabled=false;
   updateDisplay();
 }
}
function clock(){ $("clock").textContent=new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(new Date()); }
async function start(){
 clock();setInterval(clock,30000);
 try{
  const r=await fetch("./data/counties.geojson");if(!r.ok)throw Error("County geometry unavailable");
  countyGeo=await r.json();initMap();render();$("refresh").addEventListener("click",()=>load(true));await load();setInterval(load,30000);
 } catch(e){console.error(e);$("connection").className="status offline";$("connection").textContent="Map unavailable";$("coverage").textContent="Unable to initialize map. Reload to retry.";}
}
start();
