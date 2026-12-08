// Read-only live check against OSM. Prints section names and member counts only (no personal data).
//
//   npm run build
//   OSM_ACCESS_TOKEN=...  node examples/smoke.mjs
//   or OSM_CLIENT_ID=... OSM_CLIENT_SECRET=... node examples/smoke.mjs   (client-credentials grant)
import {
  OsmClient, OsmOAuth, OsmTokenManager, PermissionLevel,
  currentTerm, hasPermission, sectionsOf, termsOf,
} from '../dist/index.js';

const { OSM_ACCESS_TOKEN, OSM_CLIENT_ID, OSM_CLIENT_SECRET } = process.env;
let accessToken;
if (OSM_ACCESS_TOKEN) {
  accessToken = OSM_ACCESS_TOKEN;
} else if (OSM_CLIENT_ID && OSM_CLIENT_SECRET) {
  const oauth = new OsmOAuth({ clientId: OSM_CLIENT_ID, clientSecret: OSM_CLIENT_SECRET });
  accessToken = new OsmTokenManager({ oauth, clientCredentialsScope: ['section:member:read'] }).provider;
} else {
  console.error('Set OSM_ACCESS_TOKEN, or OSM_CLIENT_ID and OSM_CLIENT_SECRET');
  process.exit(1);
}

const osm = new OsmClient({ accessToken, headers: { 'User-Agent': 'osm-ts smoke test' } });
const startup = await osm.startup.getData();
const roles = sectionsOf(startup).filter((r) => hasPermission(r, 'member', PermissionLevel.Read));
console.log(`${roles.length} section(s) with member read access`);

for (const role of roles) {
  const term = currentTerm(termsOf(startup, role.sectionid));
  if (!term) {
    console.log(`- ${role.groupname} / ${role.sectionname}: no terms`);
    continue;
  }
  const members = await osm.members.list(role.sectionid, term.termid, { section: role.section });
  console.log(`- ${role.groupname} / ${role.sectionname} (${role.section}), ${term.name}: ${members.length} members`);
}
console.log('Rate limit:', osm.http.rateLimit ?? 'no headers seen');
