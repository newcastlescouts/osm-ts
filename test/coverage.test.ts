import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { OsmClient } from '../src/index.js';
import { mockFetch } from './helpers.js';

/**
 * Every operation in the community OpenAPI spec (each `action` value
 * counted separately) must be reachable through a typed client method, and
 * every client method must call a documented operation.
 */

/** Operations deliberately not wrapped, with the reason. */
const NOT_WRAPPED: Record<string, string> = {
  'GET /ext/generic/startup/ getData': 'Permanently removed by OSM (410 Gone); use getDataPayload',
  'GET /ext/members/email/ getSelectedEmailsFromContacts': 'Superseded by the POST form (email.resolveRecipients)',
  'POST /ext/finances/accounting/financial_year/cashbook/transactions/uploads/ manifest':
    'Duplicate of the GET form (files.cashbookReceipts)',
  'POST /ext/generic/featureusage/ add': 'OSM web-UI telemetry; integrations should not call it',
};

type SpecOp = { key: string; method: string; regex: RegExp; action?: string };

function specOperations(): SpecOp[] {
  const spec = parse(readFileSync(new URL('../spec/openapi.yaml', import.meta.url), 'utf8'));
  const ops: SpecOp[] = [];
  for (const [path, item] of Object.entries<any>(spec.paths)) {
    const regex = new RegExp(`^${path.replace(/[.]/g, '\\.').replace(/\{[^}]+\}/g, '[^/]+')}$`);
    for (const method of ['get', 'post']) {
      const op = item[method];
      if (!op) continue;
      const actionParam = (op.parameters ?? []).find((p: any) => p.name === 'action' && p.in === 'query');
      const actions: (string | undefined)[] = actionParam?.schema?.enum ?? [undefined];
      for (const action of actions) {
        const M = method.toUpperCase();
        ops.push({ key: `${M} ${path}${action ? ` ${action}` : ''}`, method: M, regex, action });
      }
    }
  }
  return ops;
}

async function exerciseClient() {
  const m = mockFetch({ body: { status: true, error: null, data: [], meta: [], items: [], ok: true } });
  const osm = new OsmClient({ accessToken: 't', fetch: m.fetch, onEvent: () => {}, rateLimit: { maxConcurrent: 50 } });
  const S = 45001;
  const T = 67890;
  const calls: Promise<unknown>[] = [
    // startup
    osm.startup.getData(),
    osm.startup.getConfig(),
    // members
    osm.members.list(S, T),
    osm.members.get(S, 1),
    osm.members.transfers(S),
    osm.members.updateField(S, 1, 'firstname', 'A'),
    osm.members.setPatrol(S, 1, 2, 1),
    osm.members.updateContact(S, 1, 1, { email1: 'a@b' }),
    osm.members.create(S, { firstname: 'A', lastname: 'B', dob: '2015-01-01', started: '2020-01-01', startedsection: '2020-01-01', termId: T }),
    osm.members.remove(S, 1, { type: 'keepall', date: '2025-01-01' }),
    osm.members.restore(1),
    osm.members.removalWarnings(S, [1]),
    osm.members.patrols(S, T),
    osm.members.setPatrolPoints(S, 2, 3),
    osm.members.census(S, T),
    osm.members.auditTrail(S, 1),
    osm.members.deletionReview(S),
    osm.members.elsewhere(S),
    osm.members.futureTransfers(S),
    osm.members.parentLoginHistory(S),
    // custom data
    osm.customData.get(S, 1),
    osm.customData.update(S, 1, 1, { email1: 'a@b' }),
    osm.customData.updateColumn(S, 1, 6, 34, 'Female'),
    // attendance
    osm.attendance.register(S, 'cubs', T),
    osm.attendance.structure(S, 'cubs', T),
    osm.attendance.mark(S, 'cubs', T, '2025-01-14', [1], 'Yes'),
    osm.attendance.badgeRequirements(S, 'cubs', '2025-01-14'),
    osm.attendance.setVisitor(S, { name: 'V', meetingDate: '2025-01-14', present: 'Yes', type: 'visitor' }),
    // programme
    osm.programme.summary(S, T),
    osm.programme.meeting(S, 9),
    osm.programme.updateMeeting(S, 9, { title: 'x' }),
    osm.programme.bookings(9),
    osm.programme.parentRotaMembers(S, 9),
    osm.programme.activity(S, 'cubs', 50001),
    osm.programme.newestActivities(S, 'cubs'),
    osm.programme.activityTags(),
    osm.programme.todoProjects(S),
    osm.programme.meetingTasks(S, 9),
    osm.programme.recipes(S),
    // events
    osm.events.list(S, T),
    osm.events.listBasic(S, { archived: true }),
    osm.events.audit(S),
    osm.events.basicDetails(7),
    osm.events.summary(7),
    osm.events.attendance(7, T),
    osm.events.payments(7, T),
    osm.events.parentPortal(7),
    osm.events.timetable(7),
    osm.events.activities(7),
    osm.kit.list(S),
    osm.kit.updateCollection(S, 4401, { name: 'Camp', items: [{ itemId: 1, quantity: 2 }] }),
    // badges
    osm.badges.available(S, 'cubs', T, 1),
    osm.badges.records(S, 'cubs', T, { badgeId: 1, badgeVersion: 0 }),
    osm.badges.requirements(S, 'cubs', { badgeId: 1, badgeVersion: 0 }),
    osm.badges.byMember(S, 'cubs', T),
    osm.badges.tagCloud(S, 'cubs', T),
    // flexi-records
    osm.flexiRecords.list(S),
    osm.flexiRecords.structure(S, 3),
    osm.flexiRecords.data(S, 3, T),
    // finance
    osm.finance.financialYears(S),
    osm.finance.transactions(70),
    osm.finance.createTransaction(S, { description: 'x', type: 'income', date: '2025-01-01', amount: 100, categories: [{ category_id: 1, item_id: 0, amount: 100 }] }),
    osm.finance.updateTransaction(5, { description: 'x', type: 'income', date: '2025-01-01', amount: 100, categories: [{ category_id: 1, item_id: 0, amount: 100 }] }),
    osm.finance.budgets(70),
    osm.finance.annualReport(70),
    osm.finance.overview(S),
    osm.finance.bankAccounts(S),
    osm.finance.bankTransactions(8),
    osm.finance.guessCategory(9),
    osm.finance.trustees(8),
    osm.finance.categories(S),
    osm.finance.existingGroupAccounts(S),
    osm.finance.comments(S),
    osm.finance.expenseCardholders(S),
    osm.finance.items(S),
    osm.finance.eventLines(7),
    osm.finance.invoices(S, T),
    osm.finance.onlinePaymentSchemes(S),
    osm.finance.onlinePaymentMerchants(S),
    // email
    osm.email.config(S),
    osm.email.deliveryReport(S),
    osm.email.deliveryReportRows(S, 3),
    osm.email.smsDeliveryReport(S),
    osm.email.campaigns(S),
    osm.email.campaignSnippets(3),
    osm.email.composeMembers(S, T),
    osm.email.drafts(S),
    osm.email.saveDraft(S, { guid: 'g', subject: 's', edits: { '0': { '0': { text: 'hi' } } } }),
    osm.email.resolveRecipients(S, [1], ['contact_primary_1']),
    osm.email.send(S, { subject: 's', from: 'A <a@b>', recipients: { '1': { emails: ['a@b'] } }, edits: { '0': { '0': { text: 'hi' } } } }),
    // files
    osm.files.programmeAttachments(S, 9),
    osm.files.emailAttachments(S, 'g'),
    osm.files.cashbookReceipts(S, 5),
    osm.files.bankAccountDocuments(S, 8),
    osm.files.activityAttachments(50001),
    osm.files.meetingLeaderResources(S, 9),
    osm.files.eventLeaderResources(S, 7),
    osm.files.riskAssessmentDocuments(S, 'meeting', 9),
    osm.files.download('/ext/finances/accounting/financial_year/cashbook/transactions/uploads/index.php?action=preview&file=a&id=5&section_id=1&s=sig'),
    // dashboard, risk assessments
    osm.dashboard.nextThings(S, 'cubs', T),
    osm.riskAssessments.categories(S),
    osm.riskAssessments.reviews(S),
    osm.riskAssessments.get(S, 'meeting', 9),
    // user, locks
    osm.user.notifications(S),
    osm.user.dismissNotification(S, 'key'),
    osm.user.setDefaultSection(S, 'cubs'),
    osm.user.menuPreferences(S),
    osm.user.favourites(S),
    osm.user.ping(100),
    osm.locks.obtain(S, 'campaign_1'),
    osm.locks.clear(S, 2),
  ];
  await Promise.all(calls);
  return m.calls.map((c) => ({ method: c.method, path: c.url.pathname, action: c.url.searchParams.get('action') ?? undefined }));
}

describe('spec coverage', () => {
  it('wraps every documented operation, and calls only documented ones', async () => {
    const ops = specOperations();
    const recorded = await exerciseClient();

    const hit = new Set<string>();
    const undocumented: string[] = [];
    for (const r of recorded) {
      const op = ops.find((o) => o.method === r.method && o.regex.test(r.path) && o.action === r.action);
      if (op) hit.add(op.key);
      else undocumented.push(`${r.method} ${r.path} ${r.action ?? ''}`);
    }

    const missing = ops.map((o) => o.key).filter((k) => !hit.has(k) && !(k in NOT_WRAPPED));
    expect(undocumented).toEqual([]);
    expect(missing).toEqual([]);
    for (const k of Object.keys(NOT_WRAPPED)) expect(ops.map((o) => o.key)).toContain(k);
    expect(ops.length).toBeGreaterThanOrEqual(113);
  });
});
