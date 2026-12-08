import { OsmHttp, type OsmHttpOptions } from './http.js';
import { AttendanceResource } from './resources/attendance.js';
import { BadgesResource } from './resources/badges.js';
import { CustomDataResource } from './resources/custom-data.js';
import { DashboardResource, RiskAssessmentsResource } from './resources/dashboard.js';
import { EmailResource } from './resources/email.js';
import { EventsResource } from './resources/events.js';
import { FilesResource } from './resources/files.js';
import { FinanceResource } from './resources/finance.js';
import { FlexiRecordsResource } from './resources/flexi-records.js';
import { MembersResource } from './resources/members.js';
import { ProgrammeResource } from './resources/programme.js';
import { StartupResource } from './resources/startup.js';
import { KitResource, LocksResource, UserResource } from './resources/user.js';

export type OsmClientOptions = OsmHttpOptions;

/**
 * Client for the Online Scout Manager API, for one OSM user.
 *
 * ```ts
 * const guard = new OsmGuard();                       // one per application
 * const osm = new OsmClient({ accessToken: tokens.provider, guard });
 * const startup = await osm.startup.getData();
 * ```
 *
 * For anything without a typed method, use `osm.http.get` / `osm.http.post`:
 * they go through the same protections.
 */
export class OsmClient {
  readonly http: OsmHttp;
  readonly startup: StartupResource;
  readonly members: MembersResource;
  readonly customData: CustomDataResource;
  readonly attendance: AttendanceResource;
  readonly programme: ProgrammeResource;
  readonly events: EventsResource;
  readonly kit: KitResource;
  readonly badges: BadgesResource;
  readonly flexiRecords: FlexiRecordsResource;
  readonly finance: FinanceResource;
  readonly email: EmailResource;
  readonly files: FilesResource;
  readonly dashboard: DashboardResource;
  readonly riskAssessments: RiskAssessmentsResource;
  readonly user: UserResource;
  readonly locks: LocksResource;

  constructor(options: OsmClientOptions) {
    const http = new OsmHttp(options);
    this.http = http;
    this.startup = new StartupResource(http);
    this.members = new MembersResource(http);
    this.customData = new CustomDataResource(http);
    this.attendance = new AttendanceResource(http);
    this.programme = new ProgrammeResource(http);
    this.events = new EventsResource(http);
    this.kit = new KitResource(http);
    this.badges = new BadgesResource(http);
    this.flexiRecords = new FlexiRecordsResource(http);
    this.finance = new FinanceResource(http);
    this.email = new EmailResource(http);
    this.files = new FilesResource(http);
    this.dashboard = new DashboardResource(http);
    this.riskAssessments = new RiskAssessmentsResource(http);
    this.user = new UserResource(http);
    this.locks = new LocksResource(http);
  }

  /** Application-wide protection shared by this client (see `OsmGuard`). */
  get guard() {
    return this.http.guard;
  }
}
