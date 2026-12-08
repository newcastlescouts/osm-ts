import type { Id, OsmSchemas, PermissionArea, SectionRole, StartupData, Term } from '../types.js';
import { Resource } from './base.js';

export class StartupResource extends Resource {
  /**
   * The signed-in user's bootstrap data: their sections (`globals.roles`),
   * terms per section (`globals.terms`) and permissions. Cache it: it is the
   * starting point for almost every other call.
   */
  async getData(signal?: AbortSignal): Promise<StartupData> {
    const res = await this.http.get<OsmSchemas['StartupDataPayload']>(
      '/ext/generic/startup/',
      { action: 'getDataPayload' },
      signal,
    );
    return res.data ?? {};
  }

  /** Global (not user-specific) site configuration. */
  async getConfig(signal?: AbortSignal): Promise<NonNullable<OsmSchemas['StartupConfigPayload']['data']>> {
    const res = await this.http.get<OsmSchemas['StartupConfigPayload']>(
      '/ext/generic/startup/',
      { action: 'getConfigPayload' },
      signal,
    );
    return res.data ?? {};
  }
}

/** Sections the user can access, from `startup.getData()`. */
export function sectionsOf(startup: StartupData): SectionRole[] {
  return (startup.globals?.roles ?? []) as SectionRole[];
}

/**
 * Whether the user's role in a section has at least `level` in `area`,
 * e.g. `hasPermission(role, 'member', PermissionLevel.Write)`.
 */
export function hasPermission(role: Pick<SectionRole, 'permissions'>, area: PermissionArea, level: number): boolean {
  const value = Number(role.permissions?.[area] ?? 0);
  return Number.isFinite(value) && value >= level;
}

/** Terms for one section, from `startup.getData()`. */
export function termsOf(startup: StartupData, sectionId: Id): Term[] {
  return (startup.globals?.terms?.[String(sectionId)] ?? []) as Term[];
}

/**
 * The term that contains `on` (default today), otherwise the next one to
 * start, otherwise the most recent. Undefined if the section has no terms.
 */
export function currentTerm(terms: readonly Term[], on: Date = new Date()): Term | undefined {
  const day = on.toISOString().slice(0, 10);
  const sorted = [...terms].sort((a, b) => a.startdate.localeCompare(b.startdate));
  return (
    sorted.find((t) => t.startdate <= day && day <= t.enddate) ??
    sorted.find((t) => t.startdate > day) ??
    sorted.at(-1)
  );
}
