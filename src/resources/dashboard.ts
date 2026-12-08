import type { Envelope, Id, OsmSchemas, SectionType } from '../types.js';
import { Resource, seg } from './base.js';

export class DashboardResource extends Resource {
  /** Upcoming meetings, events, birthdays, outstanding payments and more. */
  nextThings(
    sectionId: Id,
    section: SectionType,
    termId: Id,
    options: { parts?: 'core' | 'agenda' | 'section_widgets' | 'user_widgets'; signal?: AbortSignal } = {},
  ): Promise<OsmSchemas['DashboardNextThings']> {
    return this.http.get(
      '/ext/dashboard/',
      { action: 'getNextThings', sectionid: sectionId, section, termid: termId, parts: options.parts },
      options.signal,
    );
  }
}

export class RiskAssessmentsResource extends Resource {
  categories(sectionId: Id, signal?: AbortSignal): Promise<OsmSchemas['RiskAssessmentCategories']> {
    return this.http.get(`/v3/risk_assessments/${seg(sectionId)}/categories`, undefined, signal);
  }

  reviews(sectionId: Id, signal?: AbortSignal): Promise<Envelope<unknown>> {
    return this.http.get(`/v3/risk_assessments/reviews/${seg(sectionId)}`, undefined, signal);
  }

  get(
    sectionId: Id,
    type: 'meeting' | 'activity' | 'generic_event' | (string & {}),
    associatedId: Id,
    signal?: AbortSignal,
  ): Promise<Envelope<unknown>> {
    return this.http.get(
      '/ext/risk_assessments/',
      { action: 'getRiskAssessment', section_id: sectionId, type, associated_id: associatedId },
      signal,
    );
  }
}
