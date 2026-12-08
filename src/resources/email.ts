import { OsmValidationError } from '../errors.js';
import type { Envelope, Id, ItemStore, OsmSchemas } from '../types.js';
import { Resource, items, seg } from './base.js';

/** Contact groups that can receive email, as used by `resolveRecipients`. */
export type EmailContactGroup =
  | 'contact_primary_1'
  | 'contact_primary_2'
  | 'contact_primary_member'
  | (string & {});

export type SelectedContactEmails = OsmSchemas['SelectedContactEmails'];

/**
 * Template content for `send` and `saveDraft`:
 * `{ regionId: { blockIndex: { text: '<html>' } } }`. A plain email uses
 * region `'0'`; campaign templates use their `snippet_id`s.
 */
export type EmailEdits = Record<string, Record<string, { text: string }>>;

export interface SendEmailInput {
  subject: string;
  /** `Display Name <address>` */
  from: string;
  cc?: string;
  /** Remember `from` as the default sender. */
  saveFrom?: boolean;
  /** Recipients: the `emails` object from `resolveRecipients`. */
  recipients: NonNullable<SelectedContactEmails['emails']>;
  edits: EmailEdits;
  /** Campaign template ID, or 0 for a plain email. Defaults to 0. */
  campaignId?: Id;
  /** Draft GUID; ties uploaded attachments to the email. */
  guid?: string;
  /** From `saveDraft`. */
  draftEmailId?: Id;
  scheduledEmailId?: Id;
}

/** Email and SMS. Sending reaches real families: test with a section of your own first. */
export class EmailResource extends Resource {
  /** Newsletter settings and the events/patrols usable as recipient filters. */
  config(sectionId: Id, signal?: AbortSignal): Promise<OsmSchemas['EmailConfig']> {
    return this.http.get('/ext/settings/emails/', { action: 'getConfig', sectionid: sectionId }, signal);
  }

  /**
   * Sent (and optionally scheduled) emails. The first row is an `ALL`
   * summary row.
   */
  deliveryReport(
    sectionId: Id,
    options: { includeScheduled?: boolean; signal?: AbortSignal } = {},
  ): Promise<Record<string, unknown>[]> {
    return this.http.get(
      '/ext/settings/emails/',
      {
        action: 'getDeliveryReport',
        sectionid: sectionId,
        generic_date: 'true',
        include_scheduled: options.includeScheduled ? 'true' : undefined,
      },
      options.signal,
    );
  }

  /** Per-recipient delivery status for one email. */
  deliveryReportRows(sectionId: Id, emailId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>[]>> {
    return this.http.get(
      '/ext/settings/emails/',
      { action: 'getDeliveryReportRows', section_id: sectionId, email_id: emailId },
      signal,
    );
  }

  async smsDeliveryReport(sectionId: Id, signal?: AbortSignal): Promise<Record<string, unknown>[]> {
    const res = await this.http.get<ItemStore<Record<string, unknown>>>(
      '/ext/members/sms/',
      { action: 'getDeliveryReport', sectionid: sectionId, dateFormat: 'uk' },
      signal,
    );
    return items(res);
  }

  /** Saved campaign (newsletter) templates. */
  campaigns(sectionId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>[]>> {
    return this.http.get('/ext/members/email/campaigns/', { action: 'listCampaigns', section_id: sectionId }, signal);
  }

  /** A campaign's content blocks. Each `snippet_id` is a region key in `EmailEdits`. */
  campaignSnippets(campaignId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>>> {
    return this.http.get(`/v3/members/email/campaigns/snippets/${seg(campaignId)}`, undefined, signal);
  }

  /** Members as the email composer lists them. */
  composeMembers(sectionId: Id, termId: Id, signal?: AbortSignal): Promise<Envelope<unknown>> {
    return this.http.get(`/v3/members/email/compose/${seg(sectionId)}`, { term_id: termId }, signal);
  }

  /** The current user's drafts for a section. */
  drafts(sectionId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>[]>> {
    return this.http.get(`/v3/members/email/draft/${seg(sectionId)}`, undefined, signal);
  }

  /** Create or update a draft (same `guid` updates the same draft). Returns the draft ID in `data`. */
  saveDraft(
    sectionId: Id,
    draft: { guid: string; subject: string; edits: EmailEdits; campaignId?: Id },
  ): Promise<Envelope<unknown>> {
    return this.http.post('/v3/members/email/draft', undefined, {
      subject: draft.subject,
      guid: draft.guid,
      section_id: sectionId,
      campaign_id: draft.campaignId ?? 0,
      edits: JSON.stringify(draft.edits),
    });
  }

  /**
   * Email addresses for members' chosen contact groups, keyed by member ID.
   * `count` is the number of addresses, not members.
   */
  resolveRecipients(
    sectionId: Id,
    memberIds: readonly Id[],
    contactGroups: readonly EmailContactGroup[],
  ): Promise<SelectedContactEmails> {
    return this.http.request({
      method: 'POST',
      path: '/ext/members/email/',
      query: { action: 'getSelectedEmailsFromContacts', sectionid: sectionId },
      form: { scouts: memberIds.join(','), contactGroups: JSON.stringify(contactGroups) },
      idempotent: true,
    });
  }

  /** Send (or schedule) an email. Never retried after a server error, so it cannot be sent twice. */
  async send(sectionId: Id, input: SendEmailInput): Promise<OsmSchemas['OkResponse']> {
    if (Object.keys(input.recipients).length === 0) throw new OsmValidationError('No recipients');
    if (!input.subject.trim()) throw new OsmValidationError('Subject is required');
    return this.http.post('/ext/members/email/', { action: 'sendTemplate', sectionid: sectionId }, {
      subject: input.subject,
      from: input.from,
      cc: input.cc ?? '',
      save_email_from: input.saveFrom ? 'true' : 'false',
      emails: JSON.stringify(input.recipients),
      edits: JSON.stringify(input.edits),
      sectionid: sectionId,
      current_section_id: sectionId,
      campaign_id: input.campaignId ?? 0,
      email_session_key: 'blank',
      guid: input.guid,
      draft_email_id: input.draftEmailId,
      scheduled_email_id: input.scheduledEmailId ?? 0,
    });
  }
}
