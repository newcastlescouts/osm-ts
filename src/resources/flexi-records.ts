import type { FlexiRecordRow, FlexiRecordStructure, FlexiRecordSummary, Id, ItemStore } from '../types.js';
import { Resource, items } from './base.js';

export class FlexiRecordsResource extends Resource {
  async list(sectionId: Id, options: { archived?: boolean; signal?: AbortSignal } = {}): Promise<FlexiRecordSummary[]> {
    const res = await this.http.get<ItemStore<FlexiRecordSummary>>(
      '/ext/members/flexirecords/',
      { action: 'getFlexiRecords', sectionid: sectionId, archived: options.archived ? 'y' : 'n' },
      options.signal,
    );
    return items(res);
  }

  structure(sectionId: Id, extraId: Id, signal?: AbortSignal): Promise<FlexiRecordStructure> {
    return this.http.get(
      '/ext/members/flexirecords/',
      { action: 'getStructure', sectionid: sectionId, extraid: extraId },
      signal,
    );
  }

  /** One row per member; custom columns are keyed `f_1`, `f_2`, … (see `parseFlexiColumns`). */
  async data(sectionId: Id, extraId: Id, termId: Id, signal?: AbortSignal): Promise<FlexiRecordRow[]> {
    const res = await this.http.get<ItemStore<FlexiRecordRow>>(
      '/ext/members/flexirecords/',
      { action: 'getData', sectionid: sectionId, extraid: extraId, termid: termId, nototal: 'true' },
      signal,
    );
    return items(res);
  }
}

/** Column definitions (`f_1` → name) from a flexi-record structure's JSON `config`. */
export function parseFlexiColumns(structure: Pick<FlexiRecordStructure, 'config'>): { id: string; name: string }[] {
  try {
    const parsed: unknown = JSON.parse(structure.config || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((c): c is { id: string; name: string } => typeof c?.id === 'string' && typeof c?.name === 'string')
      .map(({ id, name }) => ({ id, name }));
  } catch {
    return [];
  }
}
