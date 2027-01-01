"use strict";
// The static site builds the same snapshot as the Docker server, per browser session.
const feeds = {
  weather: {status:"loading", updated:null, data:{}},
  air: {status:"loading", updated:null, data:{}},
  alerts: {status:"loading", updated:null, data:[]}
};
const nextRefresh = {};
async function requestJSON(url) {
  const response = await fetch(url, {signal:AbortSignal.timeout(15000), cache:"no-store"});
  if (!response.ok) throw Error("HTTP " + response.status);
  return response.json();
}

async function getAlerts() {
  let url = "https://api.weather.gov/alerts/active?area=CA";
  const seen = new Set(), alerts = [];
  while (url) {
    if (!/^https:\/\/api\.weather\.gov\/alerts(\/active)?\?/.test(url) || seen.has(url) || seen.size >= 20)
      throw Error("Invalid NWS pagination");
    seen.add(url);
    const page = await requestJSON(url);
    for (const {properties} of page.features) {
      if (!properties.event || !Number.isFinite(Date.parse(properties.expires))) throw Error("Invalid alert");
      if (Date.parse(properties.expires) > Date.now()) alerts.push(properties);
    }
    url = page.pagination?.next;
  }
  return alerts;
}

const weatherUnits = {temperature_2m:"°F",relative_humidity_2m:"%",wind_speed_10m:"mp/h",
  precipitation:"inch",snowfall:"inch",snow_depth:"ft",weather_code:"wmo code"};
const dailyUnits = {temperature_2m_max:"°F",temperature_2m_min:"°F",
  precipitation_probability_max:"%",weather_code:"wmo code"};

function observation(row, weather) {
  const {current, current_units, daily, daily_units, utc_offset_seconds:offset} = row;
  if (!(weather ? [-28800,-25200] : [0]).includes(offset)) return;
  const stamp = Date.parse(current?.time + "Z") - offset * 1000;
  if (!Number.isFinite(stamp) || !(current.interval > 0 && current.interval <= 3600)) return;
  if (!fresh(new Date(stamp).toISOString(),weather ? 60 : 90,Date.now())) return;
  const record = {received:new Date().toISOString(), time:current.time, interval:current.interval, model_at:new Date(stamp).toISOString()};
  const units = weather ? weatherUnits : {us_aqi:"USAQI"};
  for (const [key,unit] of Object.entries(units)) {
    const value = current[key];
    if (current_units?.[key] !== unit || !number(value)) continue;
    if (key !== "temperature_2m" && value < 0) continue;
    if (key === "relative_humidity_2m" && value > 100) continue;
    record[key] = value;
  }
  if (!number(weather ? record.temperature_2m : record.us_aqi)) return;
  if (weather && validWeek(daily) && daily.time[0] === pacificDate.format(Date.now()) && Object.entries(dailyUnits).every(([key,unit]) =>
    daily_units?.[key] === unit && daily[key]?.length === 7 && daily[key].every(number))) {
    record.daily = daily;
    record.forecast_at = new Date().toISOString();
  }
  return record;
}

async function getBatch(batch, weather) {
  const url = new URL(weather ? "https://api.open-meteo.com/v1/forecast" :
    "https://air-quality-api.open-meteo.com/v1/air-quality");
  url.search = new URLSearchParams({
    latitude:batch.map(f=>f.properties.lat).join(","),
    longitude:batch.map(f=>f.properties.lon).join(","),
    ...(weather ? {current:Object.keys(weatherUnits).join(","), timezone:"America/Los_Angeles",
      daily:Object.keys(dailyUnits).join(","), forecast_days:7, temperature_unit:"fahrenheit",
      wind_speed_unit:"mph", precipitation_unit:"inch"} : {current:"us_aqi"})
  });
  const rows = await requestJSON(url);
  if (!Array.isArray(rows) || rows.length !== batch.length) throw Error("Incomplete county batch");
  // Open-Meteo omits location_id for index zero, sometimes for every row.
  if (rows.some(row=>row.location_id != null)) {
    rows.sort((a,b)=>(a.location_id ?? 0)-(b.location_id ?? 0));
    if (rows.some((row,i)=>(row.location_id ?? 0)!==i)) throw Error("Invalid location IDs");
  }
  return batch.map((f,i)=>[f.id,observation(rows[i],weather)]);
}

async function countyFeed(features, name) {
  const batches = [];
  for (let i=0; i<features.length; i+=20) batches.push(getBatch(features.slice(i,i+20),name==="weather"));
  const results = await Promise.allSettled(batches);
  const incoming = new Map(results.flatMap(r=>r.status==="fulfilled" ? r.value : []));
  const data = {};
  let count = 0, complete = true;
  for (const {id} of features) {
    const old = feeds[name].data[id], row = incoming.get(id);
    if (!row) {
      if (old) data[id] = {...old,cached:true};
      continue;
    }
    count++;
    if (name==="weather" && !row.daily) {
      complete = false;
      if (old?.daily) Object.assign(row,{daily:old.daily,forecast_at:old.forecast_at,forecast_cached:true});
    }
    if (Object.entries(layers).some(([key,layer])=>layer.source===name && !number(row[key]))) complete=false;
    data[id] = row;
  }
  if (!count) throw Error("No county readings");
  return {data,status:complete && count===features.length ? "ok" : "partial"};
}

async function refreshFeeds(features, force, publish) {
  await Promise.all(Object.keys(feeds).map(async name=>{
    if (!force && Date.now()<nextRefresh[name]) return;
    const feed = feeds[name];
    try {
      const result = name==="alerts" ? {data:await getAlerts(),status:"ok"} : await countyFeed(features,name);
      Object.assign(feed,result,{updated:new Date().toISOString()});
    } catch (error) {
      feed.status = feed.updated ? "stale" : "unavailable";
      console.warn(name,error);
    }
    const minutes = name==="alerts" || feed.status!=="ok" ? 5 : 30;
    nextRefresh[name] = Date.now()+minutes*60000;
    publish(feeds);
  }));
}
