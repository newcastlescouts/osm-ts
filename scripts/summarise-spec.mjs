import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
const spec = parse(readFileSync(process.argv[2], 'utf8'));
const deref = (o) => o?.$ref ? o.$ref.split('/').reduce((a, k) => k === '#' ? spec : a[k], null) : o;
const fmtSchema = (s) => { s = deref(s) || {}; if (s.enum) return s.enum.join('|'); return s.type || (s.$ref ?? '?'); };
for (const [p, item] of Object.entries(spec.paths)) {
  for (const [m, op] of Object.entries(item)) {
    if (!['get','post','put','delete','patch'].includes(m)) continue;
    const params = [...(item.parameters||[]), ...(op.parameters||[])].map(deref)
      .map(x => `${x.in[0]}:${x.name}${x.required?'*':''}=${fmtSchema(x.schema)}`);
    let body = '';
    const rb = op.requestBody && deref(op.requestBody);
    if (rb) { const c = Object.entries(rb.content)[0]; const s = deref(c[1].schema)||{};
      body = ` BODY(${c[0].split('/')[1]}): ` + Object.entries(s.properties||{}).map(([k,v]) => `${k}${(s.required||[]).includes(k)?'*':''}=${fmtSchema(v)}`).join(', '); }
    const r = op.responses?.['200'] && deref(op.responses['200']);
    const rs = r?.content ? Object.values(r.content)[0].schema : null;
    const resp = rs ? (rs.$ref ? rs.$ref.split('/').pop() : rs.oneOf ? 'oneOf['+rs.oneOf.map(x=>x.$ref?.split('/').pop()||x.type).join(',')+']' : rs.type) : '-';
    console.log(`${m.toUpperCase()} ${p} [${(op.tags||[]).join(',')}] ${op.summary||''}\n   ${params.join(' ')}${body}\n   -> ${resp}${op['x-actions']?' x-actions':''}`);
  }
}
