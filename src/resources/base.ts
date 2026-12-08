import type { OsmHttp } from '../http.js';
import type { Envelope, Id, ItemStore } from '../types.js';

export abstract class Resource {
  constructor(protected readonly http: OsmHttp) {}
}

/** Encode one path segment. */
export function seg(id: Id): string {
  return encodeURIComponent(String(id));
}

/** Items from a Dojo item store, or `[]` when OSM returns an empty body for no data. */
export function items<T>(store: ItemStore<T> | undefined | null): T[] {
  return store?.items ?? [];
}

/** `data` from a `/v3/`-style envelope. */
export function data<T>(env: Envelope<T, unknown>): T {
  return env.data;
}
