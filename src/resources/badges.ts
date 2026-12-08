import type { BadgeRecordRow, BadgesByMember, BadgeTypeId, Envelope, Id, OsmSchemas, SectionType } from '../types.js';
import { Resource } from './base.js';

export class BadgesResource extends Resource {
  /** Badges of one type available to the section. */
  async available(
    sectionId: Id,
    section: SectionType,
    termId: Id,
    typeId: BadgeTypeId,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>[]> {
    const res = await this.http.get<Envelope<Record<string, unknown>[]>>(
      '/ext/badges/records/',
      { action: 'getAvailableBadges', section, sectionid: sectionId, term_id: termId, type_id: typeId },
      signal,
    );
    return res.data ?? [];
  }

  /** Per-member progress on one badge version. */
  async records(
    sectionId: Id,
    section: SectionType,
    termId: Id,
    badge: { badgeId: Id; badgeVersion: Id; typeId?: BadgeTypeId },
    signal?: AbortSignal,
  ): Promise<BadgeRecordRow[]> {
    const res = await this.http.get<Envelope<BadgeRecordRow[]>>(
      '/ext/badges/records/',
      {
        action: 'getBadgeRecords',
        section,
        section_id: sectionId,
        term_id: termId,
        badge_id: badge.badgeId,
        badge_version: badge.badgeVersion,
        type_id: badge.typeId,
      },
      signal,
    );
    return res.data ?? [];
  }

  /** The requirement columns for one badge version. */
  async requirements(
    sectionId: Id,
    section: SectionType,
    badge: { badgeId: Id; badgeVersion: Id },
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>[]> {
    const res = await this.http.get<OsmSchemas['ItemStore']>(
      '/ext/badges/records/',
      {
        action: 'getColumnsForBadge',
        section,
        section_id: sectionId,
        badge_id: badge.badgeId,
        badge_version: badge.badgeVersion,
      },
      signal,
    );
    return res?.items ?? [];
  }

  /** Every member's badges. */
  async byMember(sectionId: Id, section: SectionType, termId: Id, signal?: AbortSignal): Promise<BadgesByMember[]> {
    const res = await this.http.get<OsmSchemas['BadgesByMemberResponse']>(
      '/ext/badges/badgesbyperson/',
      { action: 'loadBadgesByMember', section, sectionid: sectionId, term_id: termId },
      signal,
    );
    return res.data ?? [];
  }

  /** Tag and badge frequencies across the term's programme. */
  tagCloud(sectionId: Id, section: SectionType, termId: Id, signal?: AbortSignal): Promise<OsmSchemas['BadgeTagCloud']> {
    return this.http.get(
      '/ext/programme/clouds/',
      { action: 'getBadgeTagCloud', sectionid: sectionId, termid: termId, section },
      signal,
    );
  }
}
