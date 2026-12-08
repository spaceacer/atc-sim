// Navigation database check: validates every dataset, shows what each map
// gets from it, and optionally compares navaid positions with an independent
// list (OurAirports navaids.csv, https://ourairports.com/data/).
//
//   npm run nav:check
//   npm run nav:check -- --ourairports path/to/navaids.csv

import { readFileSync } from 'node:fs';
import { DATASETS, distanceNm, parseAipCoord, validateDataset } from '../src/data/nav/index.js';
import { MAPS } from '../src/data/scenarios.js';

let errors = 0;
for (const ds of DATASETS) {
  const issues = validateDataset(ds);
  errors += issues.filter((i) => i.level === 'error').length;
  console.log(`${ds.country}: ${ds.navaids.length} navaids, ${ds.waypoints.length} waypoints, ${ds.procedures.length} procedures; ${issues.length} issues`);
  for (const i of issues) console.log(`  ${i.level}: ${i.message}`);
  for (const s of ds.sources) console.log(`  source ${s.id}: ${s.title}, ${s.amendment}, effective ${s.effective}, read ${s.retrieved}`);
}

for (const m of MAPS) {
  const a = m.airport;
  const real = a.fixes.filter((f) => f.source === 'real').map((f) => f.name + (f.sameAs ? `(=${f.sameAs})` : ''));
  const gen = a.fixes.filter((f) => f.kind !== 'exit' && f.source !== 'real').map((f) => f.name);
  const gates = a.fixes.filter((f) => f.kind === 'exit').map((f) => (f.toward ? `${f.name} ${f.toward.bearing}°/${f.toward.distNm}nm` : f.name));
  console.log(`\n${a.icao}: real ${real.join(' ') || '-'}\n  generated ${gen.join(' ') || '-'}\n  gates ${gates.join(', ') || '-'}`);
}

const i = process.argv.indexOf('--ourairports');
if (i > 0 && process.argv[i + 1]) {
  const rows = parseCsv(readFileSync(process.argv[i + 1], 'utf8'));
  const head = rows[0];
  const col = (n: string) => head.indexOf(n);
  console.log('\nNavaids against OurAirports (nm apart):');
  for (const ds of DATASETS) {
    for (const n of ds.navaids) {
      const own = parseAipCoord(n.coord);
      const match = rows.slice(1).filter((r) => r[col('ident')] === n.ident && r[col('iso_country')] === ds.country);
      if (!own || match.length === 0) {
        console.log(`  ${n.ident.padEnd(4)} not listed`);
        continue;
      }
      const d = Math.min(...match.map((r) => distanceNm(own, { lat: +r[col('latitude_deg')], lon: +r[col('longitude_deg')] })));
      console.log(`  ${n.ident.padEnd(4)} ${d.toFixed(2)}${d > 0.5 ? '  <-- check' : ''}`);
    }
  }
}

process.exitCode = errors > 0 ? 1 : 0;

function parseCsv(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const out: string[] = [];
      let cur = '';
      let q = false;
      for (const ch of line) {
        if (ch === '"') q = !q;
        else if (ch === ',' && !q) {
          out.push(cur);
          cur = '';
        } else cur += ch;
      }
      out.push(cur);
      return out;
    });
}
