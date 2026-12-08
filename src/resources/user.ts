import { OsmValidationError } from '../errors.js';
import type { Envelope, Id, SectionType } from '../types.js';
import { Resource, seg } from './base.js';

/** The signed-in user's own settings and notifications. */
export class UserResource extends Resource {
  notifications(sectionId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>[]>> {
    return this.http.get('/ext/users/notifications/', { action: 'get', section_id: sectionId }, signal);
  }

  /** Hide a notification (by its `dismiss` key) until `expires` (`yyyy-mm-dd`). */
  dismissNotification(sectionId: Id, dismissKey: string, expires?: string): Promise<Envelope<unknown>> {
    return this.http.post('/ext/users/notifications/', { action: 'dismiss' }, {
      section_id: sectionId,
      item: dismissKey,
      expires,
    });
  }

  /** Choose the section that opens by default after login. */
  setDefaultSection(sectionId: Id, section: SectionType): Promise<Envelope<unknown>> {
    return this.http.post('/ext/settings/accountpreferences/', {
      action: 'updateDefaultSection',
      section_id: sectionId,
      section,
    });
  }

  menuPreferences(sectionId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>>> {
    return this.http.get(`/v3/menu-preferences/${seg(sectionId)}`, undefined, signal);
  }

  favourites(sectionId: Id, options: { termId?: Id; signal?: AbortSignal } = {}): Promise<Envelope<unknown>> {
    return this.http.get(`/v3/favourites/${seg(sectionId)}`, { term_id: options.termId }, options.signal);
  }

  /** Web-session keep-alive. `inactive` is seconds since the user's last interaction. */
  ping(userId: Id): Promise<{ inactive?: number; [key: string]: unknown }> {
    return this.http.request({ method: 'POST', path: '/ext/users/auth/', query: { action: 'ping', user_id: userId }, idempotent: true });
  }
}

/** Advisory edit locks, e.g. `campaign_<id>` while editing an email campaign. */
export class LocksResource extends Resource {
  /** Returns a `lock_id` in `data`. Re-obtain before `durationSeconds` runs out to keep it. */
  obtain(
    sectionId: Id,
    item: string,
    options: { durationSeconds?: number; readAllowed?: boolean; writeAllowed?: boolean } = {},
  ): Promise<Envelope<unknown>> {
    return this.http.post('/ext/generic/locks/', { action: 'obtain' }, {
      item,
      duration: options.durationSeconds ?? 60,
      read_allowed: options.readAllowed ?? true,
      write_allowed: options.writeAllowed ?? false,
      type: 'write',
      section_id: sectionId,
    });
  }

  clear(sectionId: Id, lockId: Id): Promise<Envelope<unknown>> {
    return this.http.post('/ext/generic/locks/', { action: 'clear' }, { lock_id: lockId, section_id: sectionId });
  }
}

/** Kit lists ("what to bring") for events. */
export class KitResource extends Resource {
  /** The kit item catalogue in `data`; the section's named lists in `meta.collections`. */
  list(sectionId: Id, signal?: AbortSignal): Promise<Envelope<unknown>> {
    return this.http.get(`/v3/kit/${seg(sectionId)}/event`, undefined, signal);
  }

  /** Save a kit list. `items` replaces the list's contents. */
  async updateCollection(
    sectionId: Id,
    collectionId: Id,
    collection: { name: string; instructions?: string; items: { itemId: Id; quantity: number }[] },
  ): Promise<Envelope<unknown>> {
    for (const i of collection.items) {
      if (!Number.isInteger(i.quantity) || i.quantity < 1) throw new OsmValidationError('Kit quantities must be positive integers');
    }
    return this.http.post(`/v3/kit/${seg(sectionId)}/event/${seg(collectionId)}`, undefined, {
      name: collection.name,
      instructions: collection.instructions ?? '',
      items: JSON.stringify(collection.items.map((i) => ({ item_id: Number(i.itemId), quantity: i.quantity }))),
    });
  }
}
