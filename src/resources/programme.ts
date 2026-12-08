import type {
  Envelope,
  Id,
  ItemStore,
  OsmSchemas,
  ProgrammeMeeting,
  ProgrammeMeetingParts,
  ProgrammeSummaryItem,
  SectionType,
} from '../types.js';
import { Resource, items, seg } from './base.js';

export class ProgrammeResource extends Resource {
  /** Meetings in a term. `verbose` adds linked badges and unavailable leaders. */
  async summary(
    sectionId: Id,
    termId: Id,
    options: { verbose?: boolean; signal?: AbortSignal } = {},
  ): Promise<ProgrammeSummaryItem[]> {
    const res = await this.http.get<ItemStore<ProgrammeSummaryItem>>(
      '/ext/programme/',
      { action: 'getProgrammeSummary', sectionid: sectionId, termid: termId, verbose: options.verbose ? 1 : undefined },
      options.signal,
    );
    return items(res);
  }

  /** Full details of one meeting. */
  async meeting(sectionId: Id, eveningId: Id, signal?: AbortSignal): Promise<ProgrammeMeeting | undefined> {
    const res = await this.http.get<{ items?: ProgrammeMeeting[] }>(
      '/ext/programme/',
      { action: 'getProgramme', sectionid: sectionId, eveningid: eveningId },
      signal,
    );
    return res?.items?.[0];
  }

  /** Change parts of a meeting. Returns the updated meeting. */
  updateMeeting(sectionId: Id, eveningId: Id, parts: ProgrammeMeetingParts): Promise<ProgrammeMeeting> {
    return this.http.post('/ext/programme/', { action: 'editEveningParts' }, {
      sectionid: sectionId,
      eveningid: eveningId,
      parts: JSON.stringify(parts),
    });
  }

  /** A meeting with its parent-helper bookings. */
  bookings(eveningId: Id, signal?: AbortSignal): Promise<Envelope<unknown>> {
    return this.http.get(`/v3/programme/${seg(eveningId)}/bookings`, undefined, signal);
  }

  /** Members who can be put on a meeting's parent helper rota. */
  async parentRotaMembers(sectionId: Id, eveningId: Id, signal?: AbortSignal): Promise<Record<string, unknown>[]> {
    const res = await this.http.get<OsmSchemas['ProgrammeParentRotaMembers']>(
      '/ext/programme/',
      { action: 'getMembersForParentRota', section_id: sectionId, evening_id: eveningId },
      signal,
    );
    return res.data ?? [];
  }

  /** One activity from OSM's shared library, with files and versions. */
  activity(
    sectionId: Id,
    section: SectionType,
    activityId: Id,
    options: { version?: Id; signal?: AbortSignal } = {},
  ): Promise<Record<string, unknown>> {
    return this.http.get(
      '/ext/programme/activities/',
      {
        action: 'getActivity',
        id: activityId,
        version: options.version ?? 0,
        activity_unique_id: 0,
        section,
        sectionid: sectionId,
      },
      options.signal,
    );
  }

  /** The newest shared activities (up to 100). */
  async newestActivities(sectionId: Id, section: SectionType, signal?: AbortSignal): Promise<Record<string, unknown>[]> {
    const res = await this.http.get<ItemStore<Record<string, unknown>>>(
      '/ext/programme/activities/',
      { action: 'searchByNewActivities', section, section_id: sectionId },
      signal,
    );
    return items(res);
  }

  /** Every activity tag in use OSM-wide. Over ten thousand entries: cache it. */
  async activityTags(signal?: AbortSignal): Promise<string[]> {
    const res = await this.http.get<ItemStore<{ name: string }>>('/ext/programme/activities/', { action: 'getTags' }, signal);
    return items(res).map((t) => t.name);
  }

  todoProjects(sectionId: Id, signal?: AbortSignal): Promise<Envelope<unknown[]>> {
    return this.http.get(`/v3/todo/projects/${seg(sectionId)}`, undefined, signal);
  }

  /** Tasks attached to a meeting; `meta.users` lists who they can be assigned to. */
  meetingTasks(sectionId: Id, eveningId: Id, signal?: AbortSignal): Promise<Envelope<unknown>> {
    return this.http.get(`/v3/todo/tasks/meeting/${seg(eveningId)}`, { section_id: sectionId }, signal);
  }

  /** The recipe database (OSM-wide and the section's own). Costs in pounds. */
  recipes(sectionId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>[]>> {
    return this.http.get('/ext/recipes/', { action: 'getRecipes', section_id: sectionId }, signal);
  }
}
