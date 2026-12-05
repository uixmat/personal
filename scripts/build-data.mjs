// Fetches the snow chart's data (Bansko, Open-Meteo archive) into src/data.
// Run: bun scripts/build-data.mjs  (needs network)
import { writeFile } from "node:fs/promises";

const OUT = new URL("../src/data/", import.meta.url);
const save = (name, data) =>
  writeFile(new URL(name, OUT), `${JSON.stringify(data)}\n`).then(() =>
    console.log(`wrote ${name}`)
  );
const iso = (d) => d.toISOString().slice(0, 10);
const today = new Date();
const round1 = (v) => Math.round(v * 10) / 10;

// Archive data lags about five days.
const end = new Date(today.getTime() - 5 * 86_400_000);

// Snow seasons run 1 Nov → 30 Apr, measured at the ski area (~2000 m), not the town.
const SKI = { lat: 41.795, lon: 23.43, elevation: 2000 };
const snowStart = `${today.getFullYear() - 3}-11-01`;
const snow = (
  await (
    await fetch(
      `https://archive-api.open-meteo.com/v1/archive?latitude=${SKI.lat}&longitude=${SKI.lon}&elevation=${SKI.elevation}&start_date=${snowStart}&end_date=${iso(end)}&daily=snowfall_sum&timezone=Europe%2FSofia`
    )
  ).json()
).daily;
const snowByDate = new Map(
  snow.time.map((t, i) => [t, snow.snowfall_sum[i] ?? 0])
);
const season = (startYear) => {
  const out = [];
  let total = 0;
  for (
    let d = Date.UTC(startYear, 10, 1);
    d <= Date.UTC(startYear + 1, 3, 30);
    d += 86_400_000
  ) {
    const key = iso(new Date(d));
    if (!snowByDate.has(key)) {
      break;
    }
    total += snowByDate.get(key);
    out.push({ day: out.length, date: key, total: round1(total) });
  }
  return out;
};
const lastSeasonStart =
  today.getMonth() >= 10 ? today.getFullYear() - 1 : today.getFullYear() - 2;
const recent = season(lastSeasonStart);
const prior = season(lastSeasonStart - 1);
const current = season(lastSeasonStart + 1);
await save("bansko-snow.json", {
  source: "Open-Meteo archive · Bansko ski area, 2000 m · snowfall, cm",
  seasons: {
    recent: {
      label: `${lastSeasonStart}–${String(lastSeasonStart + 1).slice(2)}`,
      days: recent,
    },
    prior: {
      label: `${lastSeasonStart - 1}–${String(lastSeasonStart).slice(2)}`,
      days: prior,
    },
  },
  current: {
    label: `${lastSeasonStart + 1}–${String(lastSeasonStart + 2).slice(2)}`,
    start: `${lastSeasonStart + 1}-11-01`,
    length: 181,
    elapsed: Math.max(
      0,
      Math.floor(
        (today.getTime() - Date.UTC(lastSeasonStart + 1, 10, 1)) / 86_400_000
      ) + 1
    ),
    snowDays: current.filter((d, i) => d.total > (current[i - 1]?.total ?? 0))
      .length,
    total: current.at(-1)?.total ?? 0,
  },
});
