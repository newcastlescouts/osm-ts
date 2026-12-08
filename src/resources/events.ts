import type {
  Envelope,
  EventAttendee,
  EventBasicDetails,
  EventPaymentRow,
  EventSummaryItem,
  Id,
  ItemStore,
} from '../types.js';
import { Resource, items, seg } from './base.js';

/** Events. Costs and payments here are in pounds, unlike the accounting API. */
export class EventsResource extends Resource {
  /** Events in a term with headline attendance counts. */
  async list(sectionId: Id, termId: Id, signal?: AbortSignal): Promise<EventSummaryItem[]> {
    const res = await this.http.get<ItemStore<EventSummaryItem>>(
      '/ext/events/summary/',
      { action: 'get', sectionid: sectionId, termid: termId },
      signal,
    );
    return items(res);
  }

  /** A lightweight list of events: the term's, or only archived ones. */
  async listBasic(
    sectionId: Id,
    options: { termId?: Id; archived?: boolean; signal?: AbortSignal } = {},
  ): Promise<{ eventid: string; name: string; startdate: string; attachments?: boolean }[]> {
    const res = await this.http.get<ItemStore<{ eventid: string; name: string; startdate: string; attachments?: boolean }>>(
      '/ext/events/summary/',
      { action: 'getEvents', sectionid: sectionId, termid: options.termId, onlyArchived: options.archived ? 1 : undefined },
      options.signal,
    );
    return items(res);
  }

  /** Recent attendance changes made by parents in the Parent Portal. */
  async audit(sectionId: Id, signal?: AbortSignal): Promise<Record<string, unknown>[]> {
    const res = await this.http.get<ItemStore<Record<string, unknown>>>(
      '/ext/events/summary/',
      { action: 'getAudit', sectionid: sectionId, type: 'portal' },
      signal,
    );
    return items(res);
  }

  basicDetails(eventId: Id, signal?: AbortSignal): Promise<Envelope<EventBasicDetails>> {
    return this.http.get(`/v3/events/event/${seg(eventId)}/basic_details`, undefined, signal);
  }

  summary(eventId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>>> {
    return this.http.get(`/v3/events/event/${seg(eventId)}/summary`, undefined, signal);
  }

  attendance(eventId: Id, termId: Id, signal?: AbortSignal): Promise<Envelope<EventAttendee[]>> {
    return this.http.get(`/v3/events/event/${seg(eventId)}/members/attendance`, { term_id: termId }, signal);
  }

  payments(eventId: Id, termId: Id, signal?: AbortSignal): Promise<Envelope<EventPaymentRow[]>> {
    return this.http.get(`/v3/events/event/${seg(eventId)}/members/payments`, { term_id: termId }, signal);
  }

  parentPortal(eventId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>>> {
    return this.http.get(`/v3/events/event/${seg(eventId)}/parent_portal`, undefined, signal);
  }

  timetable(eventId: Id, signal?: AbortSignal): Promise<Envelope<Record<string, unknown>>> {
    return this.http.get(`/v3/events/event/${seg(eventId)}/timetable`, undefined, signal);
  }

  /** "At home" activities attached to the event. */
  activities(eventId: Id, signal?: AbortSignal): Promise<Envelope<unknown[]>> {
    return this.http.get(`/v3/events/event/${seg(eventId)}/activities`, undefined, signal);
  }
}
