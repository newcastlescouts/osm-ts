import { OsmValidationError } from '../errors.js';
import type { BinaryResponse } from '../http.js';
import type { Id, OsmSchemas } from '../types.js';
import { Resource } from './base.js';

export type FileManifest = OsmSchemas['FileManifestResponse'];

interface ManifestOptions {
  /** Directory within the manifest. Defaults to `/`. */
  path?: string;
  /** Include uploads not yet committed. */
  temp?: boolean;
  signal?: AbortSignal;
}

const temp = (o: ManifestOptions) => (o.temp === undefined ? undefined : String(o.temp));

/**
 * File attachments. Each feature has a manifest listing its files and, in
 * `data.config.endpoints`, which file operations it allows. Download a file
 * with `download(entry.preview)`.
 */
export class FilesResource extends Resource {
  /** Attachments of a programme meeting. */
  programmeAttachments(sectionId: Id, eveningId: Id, o: ManifestOptions = {}): Promise<FileManifest> {
    return this.http.get(
      '/ext/programme/',
      {
        action: 'programmeAttachmentsManifest',
        id: eveningId,
        section_id: sectionId,
        path: o.path ?? '/',
        temp: temp(o) ?? 'false',
        upload_mode: 'programme',
      },
      o.signal,
    );
  }

  /** Attachments of an email being composed (`guid` identifies the draft). */
  emailAttachments(sectionId: Id, guid: string, o: ManifestOptions = {}): Promise<FileManifest> {
    return this.http.get(
      '/ext/members/email/',
      { action: 'emailerAttachmentsManifest', section_id: sectionId, id: guid, guid, path: o.path ?? '/', temp: temp(o) },
      o.signal,
    );
  }

  /**
   * Receipts on a cashbook transaction. With `temp: true`, `id` is the
   * client-generated `attachments_id` GUID used before the transaction exists.
   */
  cashbookReceipts(
    sectionId: Id,
    transactionId: Id,
    o: ManifestOptions & { bankAccountTransactionId?: Id } = {},
  ): Promise<FileManifest> {
    return this.http.get(
      '/ext/finances/accounting/financial_year/cashbook/transactions/uploads/',
      {
        action: 'manifest',
        id: transactionId,
        section_id: sectionId,
        path: o.path ?? '/',
        temp: temp(o),
        bank_account_transaction_id: o.bankAccountTransactionId,
      },
      o.signal,
    );
  }

  /** Documents (e.g. statements) on a bank account. */
  bankAccountDocuments(sectionId: Id, bankAccountId: Id, o: ManifestOptions = {}): Promise<FileManifest> {
    return this.http.get(
      '/ext/finances/accounting/bank_accounts/uploads/',
      { action: 'manifest', id: bankAccountId, section_id: sectionId, path: o.path ?? '/' },
      o.signal,
    );
  }

  /** Attachments of an activity in the shared library. */
  activityAttachments(activityId: Id, o: ManifestOptions & { activityUniqueId?: Id } = {}): Promise<FileManifest> {
    return this.http.get(
      '/ext/programme/activities/attachments/files/',
      {
        action: 'manifest',
        id: activityId,
        activity_id: activityId,
        activity_unique_id: o.activityUniqueId,
        section_id: 0,
        path: o.path ?? '/',
        temp: temp(o),
      },
      o.signal,
    );
  }

  /** Leader resources shared to the Parent Portal for a meeting (read-only). */
  meetingLeaderResources(sectionId: Id, eveningId: Id, o: ManifestOptions = {}): Promise<FileManifest> {
    return this.http.get(
      '/ext/mymember/programme/leader_resources/',
      { action: 'manifest', id: eveningId, section_id: sectionId, path: o.path ?? '/', temp: temp(o) },
      o.signal,
    );
  }

  /** Leader resources for an event (read-only). */
  eventLeaderResources(sectionId: Id, eventId: Id, o: ManifestOptions = {}): Promise<FileManifest> {
    return this.http.get(
      '/ext/mymember/events/leader_resources/',
      { action: 'manifest', id: eventId, event_id: eventId, section_id: sectionId, path: o.path ?? '/', temp: temp(o) },
      o.signal,
    );
  }

  /** Documents attached to a risk assessment. */
  riskAssessmentDocuments(
    sectionId: Id,
    type: 'meeting' | (string & {}),
    associatedId: Id,
    o: ManifestOptions = {},
  ): Promise<FileManifest> {
    return this.http.get(
      '/ext/risk_assessments/uploads/',
      { action: 'manifest', id: associatedId, type, section_id: sectionId, path: o.path ?? `/${type}/`, temp: temp(o) },
      o.signal,
    );
  }

  /**
   * Download a file using a `preview` (or `preview_sizes`) URL from a
   * manifest, unchanged: OSM signs the parameters.
   */
  async download(previewUrl: string, signal?: AbortSignal): Promise<BinaryResponse> {
    const url = new URL(previewUrl, this.http.baseUrl);
    if (url.origin !== new URL(this.http.baseUrl).origin || !url.pathname.startsWith('/ext/')) {
      throw new OsmValidationError('download() only accepts OSM /ext/ preview URLs from a manifest');
    }
    return this.http.binary(url.pathname, Object.fromEntries(url.searchParams), signal);
  }
}
