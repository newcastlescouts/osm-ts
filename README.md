# osm-ts

A TypeScript client for the [Online Scout Manager](https://www.onlinescoutmanager.co.uk) (OSM) API.

It is built on the community OpenAPI spec at
<https://opensource.newcastlescouts.org.uk/> ([repo](https://github.com/newcastlescouts/osm-api-docs)).
OSM does not publish or support a public API, so endpoints can change without notice.
This project is not endorsed by or affiliated with OSM.

- Typed methods for every operation in the community spec (members, contacts, patrols, attendance, programme, events, kit, badges, flexi-records, finance, email, files, dashboard, risk assessments, user settings)
- Built-in resilience: a circuit breaker for failing requests, quota and 429 handling, retries with backoff, and a latch that stops all requests once OSM blocks the app
- OAuth 2.0 helpers: authorization code, refresh, client credentials, and a token manager that refreshes automatically
- No runtime dependencies. Needs Node 20+ or any runtime with `fetch`. Ships ESM and CJS.

## Quick start

```ts
import { OsmClient, OsmOAuth, OsmTokenManager, currentTerm, sectionsOf, termsOf } from '@newcastlescouts/osm-ts';

const oauth = new OsmOAuth({
  clientId: process.env.OSM_CLIENT_ID!,
  clientSecret: process.env.OSM_CLIENT_SECRET!,
});

// For scripts that only use your own sections:
const tokens = new OsmTokenManager({ oauth, clientCredentialsScope: ['section:member:read'] });
const osm = new OsmClient({ accessToken: tokens.provider });

const startup = await osm.startup.getData();
for (const s of sectionsOf(startup)) {
  const term = currentTerm(termsOf(startup, s.sectionid));
  if (!term) continue;
  const members = await osm.members.list(s.sectionid, term.termid);
  console.log(`${s.groupname} ${s.sectionname}: ${members.length} members`);
}
```

### Signing in other users (authorization code)

```ts
const oauth = new OsmOAuth({ clientId, clientSecret, redirectUri: 'https://example.org/osm/callback' });

// 1. Redirect the user. Store `state` in their session first.
res.redirect(oauth.authorizationUrl({ state, scope: ['section:member:read', 'section:event:read'] }));

// 2. On the callback, check `state`, then:
const tokenSet = await oauth.exchangeCode(req.query.code);

// 3. Later, keep the token fresh and save rotated refresh tokens:
const manager = new OsmTokenManager({ oauth, tokens: tokenSet, onTokens: (t) => saveTokens(userId, t) });
const osm = new OsmClient({ accessToken: manager.provider });
```

Tokens are requested with the client ID and secret in the form body, as PHP's league/oauth2-client does (this is how Newcastle's Patrol Planner signs in).
Scopes are joined with spaces. If OSM rejects a request with several scopes, pass `scopeSeparator: ','` to match League's `GenericProvider`.

To check what a user may do in a section, use `hasPermission(role, 'member', PermissionLevel.Write)` on an entry from `sectionsOf(startup)`.

Create the OAuth application in OSM under **Settings → My Account Details → Developer Tools**.
Keep the client secret on the server.

## Resilience: staying on OSM's good side

OSM blocks applications that misbehave, and repeated blocks become permanent.
Every request goes through these checks, in this order, before anything is sent:

1. **Block latch.** If OSM ever sent `X-Blocked`, the request is refused with `OsmBlockedError`.
2. **Gone list.** If this endpoint (method, path and `action`) returned 410, the request is refused with `OsmGoneError`.
3. **Circuit breaker.** If too many recent requests failed, the request is refused with `OsmCircuitOpenError`.
4. **Rate limiter.** The request waits for quota, for any 429 pause to end and for a concurrency slot. If the wait would exceed `maxWaitMs`, it is refused with `OsmRateLimitError`.

Each response is then handled like this:

| Response | Retried? | Counts against the circuit? | Error |
|---|---|---|---|
| 2xx with a normal body | | resets it after a trial | |
| 2xx with `status: false`, `ok: false`, `false` or an `error` string | no | **yes** | `OsmApiError` |
| 2xx with a body that isn't JSON | no | **yes** | `OsmParseError` |
| 401, with a token provider | once, with `forceRefresh` (doesn't use up a retry) | only if it fails again | `OsmAuthError` |
| 400, 403, 404, 422 and other 4xx | no | **yes** | `OsmHttpError`, `OsmAuthError` or `OsmNotFoundError` |
| 410 | no, and never called again | **yes** | `OsmGoneError` |
| 429 | yes, after `Retry-After` (default 60 s). Every request from that client pauses, not just the one that got the 429. Retried even for POST, because OSM did not process it. | no | `OsmRateLimitError` |
| 5xx | GET and idempotent requests: yes, with jittered exponential backoff, honouring `Retry-After`. POST: never, because it may have been processed. | **yes**, once the retries run out | `OsmServerError` |
| Network error or timeout | the same as 5xx | **yes**, once the retries run out | `OsmNetworkError` |
| Any response with `X-Blocked` | no | (latched) | `OsmBlockedError` |
| Any response with `X-Deprecated` | | | a `deprecated` event, once per endpoint |

Input rejected by the client (`OsmValidationError`), cancelled requests and token-provider errors never count against the circuit.

### Circuit breaker

OSM blocks applications that "frequently perform invalid requests". The breaker stops a bug from turning into a block:

- **closed:** requests flow. Failures are counted in a sliding window (default 5 failures in 60 s).
- **open:** every request is refused without contacting OSM for the cool-down (default 30 s).
- **half-open:** one trial request is allowed. If it succeeds, the circuit closes. If it fails, the circuit reopens and the cool-down doubles (up to 10 minutes).

### One guard per application

Blocks apply to the whole application, so the circuit breaker, block latch and gone list live in an `OsmGuard`.
Share one guard between every client in a process. Rate limits apply to each user, so each client keeps its own limiter.

```ts
import { OsmClient, OsmGuard } from '@newcastlescouts/osm-ts';

const guard = new OsmGuard({
  circuitBreaker: { failureThreshold: 5, windowMs: 60_000, cooldownMs: 30_000 },
  blocked: await db.loadOsmBlock(),          // restore a block across restarts
  onEvent: (e) => {
    if (e.type === 'blocked') db.saveOsmBlock(e.reason);
    log.warn('osm', e);
  },
});

const clientFor = (user) =>
  new OsmClient({
    accessToken: user.tokens.provider,
    guard,
    retry: { maxRetries: 2, baseDelayMs: 500, maxDelayMs: 30_000 },
    rateLimit: { reserve: 10, maxConcurrent: 2, minIntervalMs: 0, maxWaitMs: 60_000 },
    headers: { 'User-Agent': 'my-app (contact@example.org)' },
    onEvent: (e) => log.debug('osm', e),     // retries, 429s, rate-limit headers, deprecations
  });
```

After a block, `guard.clearBlocked()` allows requests again. Call it only after you have fixed the cause and OSM has lifted the block. `guard.breaker.reset()` closes the circuit by hand.
Without a guard, each client makes its own, and without `onEvent` the client warns on the console about blocks, an opening circuit, gone endpoints and deprecations.

### Other OSM rules

- **POST bodies must be `application/x-www-form-urlencoded`.** Every POST is form-encoded with PHP-style `key[0]` / `key[sub]` fields. There is no way to send JSON.
- **Validate input.** Methods check what they can before sending. For example, cashbook splits must sum to the amount in integer pence, attendance with no members sends nothing, and `members.remove({ type: 'erase' })` needs `confirmErase: true`.
- **Bots.** If your app lets unauthenticated people trigger API calls, apply your own lower rate limits and check they are not bots.

## Personal data

These endpoints return personal data about young people and their families.
Fetch only what you need, don't log it, and follow your organisation's data protection policy.
`customData.get` returns contacts and medical details. Call it only when you need them.

## Notes and gotchas

- **Money:** the accounting API (`osm.finance`) uses integer **pence**. Event endpoints use **pounds**.
- **IDs:** OSM mixes strings and numbers. Every method accepts either (`Id = string | number`).
- **Section type:** some legacy endpoints need the section type (`'cubs'`, `'scouts'`, …) as well as the ID. It is `section` on each entry of `sectionsOf(startup)`.
- **Return shapes:** `/ext/` item-store endpoints return the `items` array. `/v3/` endpoints return the whole `{ status, error, data, meta }` envelope, because `meta` often carries useful flags.
- **Raw access:** call `osm.http.get(path, query)`, `osm.http.post(path, query, form)` or `osm.http.request({ ..., idempotent })`. You still get the same protections.
- `action=getData` on `/ext/generic/startup/` is gone (HTTP 410). `startup.getData()` uses `getDataPayload`.

## Coverage

Every operation in the community spec is wrapped: all 88 path-and-method operations, which make 113 operations once each `action` value is counted separately. The 4 exceptions are listed below. `test/coverage.test.ts` checks this both ways against `spec/openapi.yaml`, so the test fails if the spec gains an operation the client doesn't wrap, or if the client calls something the spec doesn't document.

| Resource | Methods |
|---|---|
| `startup` | `getData`, `getConfig`, plus the `sectionsOf`, `termsOf`, `currentTerm` and `hasPermission` helpers |
| `members` | `list`, `get`, `transfers`, `updateField`, `setPatrol`, `updateContact`, `create`, `remove`, `restore`, `removalWarnings`, `patrols`, `setPatrolPoints`, `census`, `auditTrail`, `deletionReview`, `elsewhere`, `futureTransfers`, `parentLoginHistory` |
| `customData` | `get`, `update`, `updateColumn` |
| `attendance` | `register`, `structure`, `mark`, `badgeRequirements`, `setVisitor` |
| `programme` | `summary`, `meeting`, `updateMeeting`, `bookings`, `parentRotaMembers`, `activity`, `newestActivities`, `activityTags`, `todoProjects`, `meetingTasks`, `recipes` |
| `events` | `list`, `listBasic`, `audit`, `basicDetails`, `summary`, `attendance`, `payments`, `parentPortal`, `timetable`, `activities` |
| `kit` | `list`, `updateCollection` |
| `badges` | `available`, `records`, `requirements`, `byMember`, `tagCloud` |
| `flexiRecords` | `list`, `structure`, `data`, plus `parseFlexiColumns` |
| `finance` | `financialYears`, `transactions`, `createTransaction`, `updateTransaction`, `budgets`, `annualReport`, `overview`, `bankAccounts`, `bankTransactions`, `guessCategory`, `trustees`, `categories`, `existingGroupAccounts`, `comments`, `expenseCardholders`, `items`, `eventLines`, `invoices`, `onlinePaymentSchemes`, `onlinePaymentMerchants` |
| `email` | `config`, `deliveryReport`, `deliveryReportRows`, `smsDeliveryReport`, `campaigns`, `campaignSnippets`, `composeMembers`, `drafts`, `saveDraft`, `resolveRecipients`, `send` |
| `files` | `programmeAttachments`, `emailAttachments`, `cashbookReceipts`, `bankAccountDocuments`, `activityAttachments`, `meetingLeaderResources`, `eventLeaderResources`, `riskAssessmentDocuments`, `download` |
| `dashboard` | `nextThings` |
| `riskAssessments` | `categories`, `reviews`, `get` |
| `user` | `notifications`, `dismissNotification`, `setDefaultSection`, `menuPreferences`, `favourites`, `ping` |
| `locks` | `obtain`, `clear` |

Four spec operations are deliberately not wrapped:

- `startup` `getData` is removed by OSM and returns 410.
- The GET form of `getSelectedEmailsFromContacts` is superseded by the POST form.
- The POST form of the cashbook receipt manifest duplicates the GET form.
- OSM's UI telemetry (`featureusage`) is not for integrations.

Parameters for `members.transfers` and `programme.parentRotaMembers` are inferred from the spec's parameter list. They have not been confirmed against live traffic.

## Development

```sh
npm install
npm test            # vitest, with fetch mocked
npm run typecheck
npm run build       # tsup → dist/ (ESM + CJS + .d.ts)

node examples/smoke.mjs  # read-only live check (after build); see the file for env vars

npm run spec:fetch    # refresh spec/openapi.yaml from the docs site
npm run spec:types    # regenerate src/generated/openapi.ts
npm run spec:summary  # one-line summary of every operation in the spec
npm run spec:describe -- /ext/members/  # full descriptions for matching paths
```

`src/generated/openapi.ts` comes from the spec, and its component schemas are exported as `OsmSchemas`.
The spec has no `operationId`s and many operations share a path with different `action` values, so the client methods are written by hand. The response types in `src/types.ts` follow the spec's examples.

## Licence

[MIT](LICENSE) © City of Newcastle Scouts. Not affiliated with or endorsed by Online Scout Manager.
