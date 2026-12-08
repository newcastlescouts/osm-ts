import type { ContactGroupId, CustomDataGroup, Id, OsmSchemas } from '../types.js';
import { Resource } from './base.js';

/**
 * Custom data holds a member's contacts, medical details and section-defined
 * fields. It is sensitive personal data about young people: fetch only what
 * you need and don't log it.
 */
export class CustomDataResource extends Resource {
  /** All custom data groups (contacts, medical, etc.) for a member. */
  async get(sectionId: Id, memberId: Id, signal?: AbortSignal): Promise<CustomDataGroup[]> {
    const res = await this.http.get<OsmSchemas['CustomDataResponse']>(
      '/ext/customdata/',
      {
        action: 'getData',
        section_id: sectionId,
        associated_id: memberId,
        associated_type: 'member',
        context: 'members',
      },
      signal,
    );
    return res.data ?? [];
  }

  /**
   * Update fields in one group, e.g. contact group 1:
   * `{ firstname: 'Sam', email1: 'sam@example.org', phone1: '07700900123' }`.
   * Field names are the columns' `varname`s from `get`.
   */
  update(
    sectionId: Id,
    memberId: Id,
    groupId: ContactGroupId | Id,
    fields: Record<string, string>,
  ): Promise<OsmSchemas['CustomDataUpdateResponse']> {
    return this.http.post('/ext/customdata/', { action: 'update', section_id: sectionId }, {
      associated_id: memberId,
      associated_type: 'member',
      group_id: groupId,
      context: 'members',
      data: fields,
    });
  }

  /** Update a single column by ID (e.g. `GENDER_COLUMN_ID`). Column IDs other than 34 vary per section. */
  updateColumn(
    sectionId: Id,
    memberId: Id,
    groupId: Id,
    columnId: Id,
    value: string,
  ): Promise<OsmSchemas['CustomDataColumnUpdateResponse']> {
    return this.http.post('/ext/customdata/', { action: 'updateColumn', section_id: sectionId }, {
      associated_id: memberId,
      associated_type: 'member',
      group_id: groupId,
      column_id: columnId,
      value,
      context: 'members',
    });
  }
}
