import { OsmValidationError } from '../errors.js';
import type {
  ContactGroupId,
  Envelope,
  Id,
  ItemStore,
  IsoDate,
  MemberColumn,
  MemberDetail,
  MemberListItem,
  MemberTransfer,
  MemberRemovalType,
  MemberUpdateResult,
  NewMember,
  NewMemberResult,
  OsmSchemas,
  Patrol,
  PatrolRank,
  SectionType,
} from '../types.js';
import { Resource, items, seg } from './base.js';

export class MembersResource extends Resource {
  /** Members in a section for a term. */
  async list(
    sectionId: Id,
    termId: Id,
    options: { section?: SectionType; sort?: 'dob' | 'firstname' | 'lastname' | 'patrol'; signal?: AbortSignal } = {},
  ): Promise<MemberListItem[]> {
    const res = await this.http.get<ItemStore<MemberListItem>>(
      '/ext/members/contact/',
      { action: 'getListOfMembers', sectionid: sectionId, termid: termId, section: options.section, sort: options.sort },
      options.signal,
    );
    return items(res);
  }

  /** Core details for one member. For contacts and medical details use `customData.get`. */
  async get(sectionId: Id, memberId: Id, options: { termId?: Id; signal?: AbortSignal } = {}): Promise<MemberDetail> {
    const res = await this.http.get<{ data: MemberDetail }>(
      '/ext/members/contact/',
      { action: 'getIndividual', sectionid: sectionId, scoutid: memberId, termid: options.termId, context: 'members' },
      options.signal,
    );
    return res.data;
  }

  /** Update one core field. Dates are `yyyy-mm-dd`. To change patrol use `setPatrol`. */
  updateField(sectionId: Id, memberId: Id, column: MemberColumn, value: string | number): Promise<MemberUpdateResult> {
    return this.http.post('/ext/members/contact/', { action: 'update' }, {
      scoutid: memberId,
      column,
      value,
      sectionid: sectionId,
      context: 'members',
    });
  }

  /** Move a member to a patrol (or a pseudo-patrol, e.g. `LEADERS_PATROL_ID`) with a rank. */
  setPatrol(sectionId: Id, memberId: Id, patrolId: Id, rank: PatrolRank = 0): Promise<MemberUpdateResult> {
    return this.http.post('/ext/members/contact/', { action: 'update' }, {
      scoutid: memberId,
      column: 'patrolid',
      value: patrolId,
      patrolleader: rank,
      sectionid: sectionId,
      context: 'members',
    });
  }

  /** Add a member to a section. */
  create(sectionId: Id, member: NewMember): Promise<NewMemberResult> {
    return this.http.post('/ext/members/contact/actions/', { action: 'newMember' }, {
      firstname: member.firstname,
      lastname: member.lastname,
      dob: member.dob,
      startedsection: member.startedsection,
      started: member.started,
      sectionid: sectionId,
      originating_section_id: sectionId,
      term_id: member.termId,
    });
  }

  /**
   * Remove a member from a section. `type` decides what is kept (see
   * `MemberRemovalType`); there is no default. `erase` is irreversible and
   * also needs `confirmErase: true`.
   */
  async remove(
    sectionId: Id,
    memberId: Id,
    options: {
      type: MemberRemovalType;
      /** Leaving date, `yyyy-mm-dd`. */
      date: IsoDate;
      confirmErase?: boolean;
      /** With `erase` only: extra data to purge. */
      additionalDataToDelete?: ('badge' | 'events' | 'finance' | 'register')[];
    },
  ): Promise<{ ok: boolean; scouts: number[] }> {
    if (options.type === 'erase' && options.confirmErase !== true) {
      throw new OsmValidationError('members.remove with type "erase" is irreversible; pass confirmErase: true');
    }
    if (options.additionalDataToDelete && options.type !== 'erase') {
      throw new OsmValidationError('additionalDataToDelete is only valid with type "erase"');
    }
    return this.http.post('/ext/members/contact/actions/', { action: 'removeMember', sectionid: sectionId }, {
      scouts: memberId,
      from_section: sectionId,
      date: options.date,
      type: options.type,
      additional_data_to_delete: options.additionalDataToDelete,
    });
  }

  /** Restore a removed member. */
  restore(memberId: Id): Promise<{ ok: boolean; scouts: number[] }> {
    return this.http.post('/ext/members/contact/actions/', { action: 'returnMember' }, { scouts: memberId });
  }

  /** Warnings OSM shows before removing these members. */
  removalWarnings(sectionId: Id, memberIds: readonly Id[]): Promise<Record<string, unknown>> {
    return this.http.request({
      method: 'POST',
      path: `/v3/members/contact/${seg(sectionId)}/removalWarnings`,
      form: { member_ids: memberIds },
      idempotent: true,
    });
  }

  /** Patrols keyed by patrol ID, each with its members. `-2` is Leaders and `-3` Young Leaders. */
  patrols(sectionId: Id, termId: Id, options: { includeNoPatrol?: boolean; signal?: AbortSignal } = {}): Promise<Record<string, Patrol>> {
    return this.http.get(
      '/ext/members/patrols/',
      {
        action: 'getPatrolsWithPeople',
        sectionid: sectionId,
        termid: termId,
        include_no_patrol: options.includeNoPatrol === undefined ? undefined : options.includeNoPatrol ? 'y' : 'n',
      },
      options.signal,
    );
  }

  /** Set a patrol's points. `points` is the new total, not an increment. */
  async setPatrolPoints(sectionId: Id, patrolId: Id, points: number): Promise<void> {
    if (!Number.isInteger(points)) throw new OsmValidationError('points must be an integer');
    await this.http.post('/ext/members/patrols/', { action: 'updatePatrolPoints', sectionid: sectionId }, {
      patrolid: patrolId,
      points,
    });
  }

  census(sectionId: Id, termId: Id, signal?: AbortSignal): Promise<OsmSchemas['CensusDetails']> {
    return this.http.get('/ext/members/census/', { action: 'getDetails', sectionid: sectionId, termid: termId }, signal);
  }

  /** Change history for a member. Read-only, although OSM uses POST. */
  auditTrail(sectionId: Id, memberId: Id): Promise<OsmSchemas['AuditTrailResponse']> {
    return this.http.request({
      method: 'POST',
      path: '/ext/audittrail/',
      query: { action: 'getAuditTrail', section_id: sectionId },
      form: { section_id: sectionId, id: memberId, type: 'member' },
      idempotent: true,
    });
  }

  /** Members OSM suggests deleting (e.g. left long ago). */
  deletionReview(sectionId: Id, signal?: AbortSignal): Promise<OsmSchemas['DeletableMembers']> {
    return this.http.get(`/v3/members/review/deletion/${seg(sectionId)}`, undefined, signal);
  }

  /** Members who left this section and are now in another. */
  elsewhere(sectionId: Id, signal?: AbortSignal): Promise<Envelope<unknown>> {
    return this.http.get(`/v3/members/review/elsewhere/${seg(sectionId)}`, undefined, signal);
  }

  /** Scheduled (future) transfers into or out of the section. */
  futureTransfers(sectionId: Id, signal?: AbortSignal): Promise<Envelope<unknown>> {
    return this.http.get(`/v3/members/review/future_transfers/${seg(sectionId)}`, undefined, signal);
  }

  /** Transfers into and out of the section. (Parameters inferred from the spec; unverified.) */
  async transfers(sectionId: Id, signal?: AbortSignal): Promise<MemberTransfer[]> {
    const res = await this.http.get<Envelope<MemberTransfer[]>>(
      '/ext/members/contact/',
      { action: 'getMemberTransfers', section_id: sectionId },
      signal,
    );
    return res.data ?? [];
  }

  /**
   * Update a contact on the member record: group 1 Primary 1, 2 Primary 2,
   * 3 Emergency, 4 Doctor, 6 the member's own details. Field names are the
   * custom data `varname`s, e.g. `{ email1: '…', phone1: '…' }`.
   */
  async updateContact(
    sectionId: Id,
    memberId: Id,
    groupId: ContactGroupId,
    fields: Record<string, string>,
  ): Promise<MemberUpdateResult> {
    if (Object.keys(fields).length === 0) throw new OsmValidationError('No contact fields to update');
    return this.http.post('/ext/members/contact/', { action: 'update' }, {
      associated_type: 'member',
      associated_id: memberId,
      group_id: groupId,
      sectionid: sectionId,
      context: 'members',
      data: fields,
    });
  }

  /** Parent Portal accounts per member and how they are used. Contains parents' names and emails. */
  parentLoginHistory(sectionId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>[]>> {
    return this.http.get(
      '/ext/settings/parents/loginhistory/',
      { action: 'getLoginHistoryMyMember', section_id: sectionId },
      signal,
    );
  }
}
