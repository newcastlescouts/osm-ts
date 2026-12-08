// Print descriptions and parameters for operations whose path contains any argument.
// Usage: MSYS_NO_PATHCONV=1 node scripts/describe-spec.mjs /ext/members/email/ ...
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
const spec = parse(readFileSync(new URL('../spec/openapi.yaml', import.meta.url), 'utf8'));
const deref = (o) => (o?.$ref ? o.$ref.split('/').slice(1).reduce((a, k) => a[k], spec) : o);
const want = process.argv.slice(2);
for (const [p, item] of Object.entries(spec.paths)) {
  if (want.length && !want.some((w) => p.includes(w))) continue;
  for (const [m, op] of Object.entries(item)) {
    if (!['get', 'post'].includes(m)) continue;
    console.log(`\n### ${m.toUpperCase()} ${p} — ${op.summary}\n${(op.description || '').trim()}`);
    for (const x of [...(item.parameters || []), ...(op.parameters || [])].map(deref))
      console.log(`  ${x.in}:${x.name}${x.required ? '*' : ''} ${JSON.stringify(deref(x.schema)?.enum ?? deref(x.schema)?.type)} ${(x.description || '').replace(/\s+/g, ' ').trim()}`);
    const rb = op.requestBody && Object.values(deref(op.requestBody).content)[0];
    const s = rb && deref(rb.schema);
    for (const [k, v] of Object.entries(s?.properties || {}))
      console.log(`  body:${k}${(s.required || []).includes(k) ? '*' : ''} ${JSON.stringify(v.enum ?? v.type)} ${(v.description || '').replace(/\s+/g, ' ').trim()}`);
  }
}
