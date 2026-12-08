import type {
  AttendanceBadgeRequirement,
  AttendanceMark,
  AttendanceRegister,
  Envelope,
  Id,
  IsoDate,
  OsmSchemas,
  SectionType,
} from '../types.js';
import { Resource, seg } from './base.js';

export class AttendanceResource extends Resource {
  /** The register for a term: one row per member, a `yyyy-mm-dd` key per meeting. */
  async register(sectionId: Id, section: SectionType, termId: Id, signal?: AbortSignal): Promise<AttendanceRegister> {
    const res = await this.http.get<AttendanceRegister | undefined>(
      '/ext/members/attendance/',
      { action: 'get', sectionid: sectionId, section, termid: termId },
      signal,
    );
    return { items: [], meetings: {}, visitors: {}, parent_rota: {}, ...res };
  }

  /** Mark members for a meeting date. */
  async mark(
    sectionId: Id,
    section: SectionType,
    termId: Id,
    date: IsoDate,
    memberIds: readonly Id[],
    mark: AttendanceMark,
    options: { completedBadges?: unknown[]; customData?: unknown[] } = {},
  ): Promise<void> {
    if (memberIds.length === 0) return;
    await this.http.post(
      '/ext/members/attendance/',
      { action: 'update', sectionid: sectionId, termid: termId },
      {
        scouts: JSON.stringify(memberIds.map(Number)),
        selectedDate: date,
        present: mark,
        section,
        sectionid: sectionId,
        completedBadges: JSON.stringify(options.completedBadges ?? []),
        customData: JSON.stringify(options.customData ?? []),
      },
    );
  }

  /** Badge requirements linked to the meeting on `date`, and who last changed them. */
  badgeRequirements(
    sectionId: Id,
    section: SectionType,
    date: IsoDate,
    signal?: AbortSignal,
  ): Promise<{ badges: AttendanceBadgeRequirement[]; badges_updated_at: { user_name?: string; date_time?: string }[] }> {
    return this.http.get(
      '/ext/members/attendance/',
      { action: 'getAttendanceBadgeRequirements', sectionid: sectionId, section, date, v: 2 },
      signal,
    );
  }

  /** Add or update a visitor on the register. */
  setVisitor(
    sectionId: Id,
    visitor: { name: string; meetingDate: IsoDate; present: 'Yes' | 'No'; type: string },
  ): Promise<Envelope<unknown>> {
    return this.http.post(`/v3/members/attendance/visitors/${seg(sectionId)}`, undefined, {
      name: visitor.name,
      meeting_date: visitor.meetingDate,
      present: visitor.present,
      type: visitor.type,
    });
  }

  /** The register's grid layout: a frozen name block, then one column per meeting. */
  structure(sectionId: Id, section: SectionType, termId: Id, signal?: AbortSignal): Promise<OsmSchemas['GridStructure']> {
    return this.http.get(
      '/ext/members/attendance/',
      { action: 'structure', sectionid: sectionId, section, termid: termId },
      signal,
    );
  }
}
