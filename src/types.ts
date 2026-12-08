import type { components } from './generated/openapi.js';

/** Raw component schemas generated from the community OpenAPI spec. */
export type OsmSchemas = components['schemas'];

/** OSM IDs arrive as strings or numbers depending on the endpoint; either is accepted. */
export type Id = string | number;

/** Section type slug. Several legacy endpoints need it alongside the section ID. */
export type SectionType =
  | 'squirrels'
  | 'beavers'
  | 'cubs'
  | 'scouts'
  | 'explorers'
  | 'adults'
  | 'waiting'
  | 'earlylearning'
  | (string & {});

/** A `yyyy-mm-dd` date string. */
export type IsoDate = string;

/** The `/v3/` envelope. `meta` is `[]` when empty (PHP's empty array). */
export interface Envelope<T, M = Record<string, unknown> | unknown[]> {
  status: boolean;
  error: string | null;
  data: T;
  meta: M;
}

/** Dojo item store used by many `/ext/` endpoints. */
export interface ItemStore<T> {
  identifier?: string;
  label?: string;
  items: T[];
}

type Open = { [key: string]: unknown };

// ---------------------------------------------------------------- Startup

export interface SectionRole extends Open {
  groupname: string;
  groupid: string;
  sectionid: string;
  sectionname: string;
  section: SectionType;
  isDefault: string;
  /** Permission level per area, e.g. `{ member: 20, badge: 10 }`. See `hasPermission`. */
  permissions: Partial<Record<PermissionArea, number | string>>;
}

export type PermissionArea =
  | 'badge'
  | 'member'
  | 'user'
  | 'register'
  | 'contact'
  | 'programme'
  | 'events'
  | 'flexi'
  | 'finance'
  | 'quartermaster'
  | (string & {});

/** OSM permission levels: each includes the ones below it. */
export const PermissionLevel = { Read: 10, Write: 20, Admin: 100 } as const;
export type PermissionLevel = (typeof PermissionLevel)[keyof typeof PermissionLevel];

export interface Term extends Open {
  termid: string;
  sectionid: string;
  name: string;
  startdate: IsoDate;
  enddate: IsoDate;
  past: boolean;
}

export type StartupData = NonNullable<OsmSchemas['StartupDataPayload']['data']>;

// ---------------------------------------------------------------- Members

/** 0 none, 1 APL/Seconder, 2 PL/Sixer, 3 SPL/Senior Sixer. */
export type PatrolRank = 0 | 1 | 2 | 3;

/** Pseudo-patrol IDs. */
export const LEADERS_PATROL_ID = -2;
export const YOUNG_LEADERS_PATROL_ID = -3;

export interface MemberListItem extends Open {
  scoutid: number;
  firstname: string;
  lastname: string;
  full_name: string;
  photo_guid: string;
  patrolid: number;
  patrol: string;
  sectionid: number;
  enddate: string | null;
  /** e.g. `10 / 2` (years / months) */
  age: string;
  patrol_role_level_label: string;
  active: boolean;
  has_invitations: boolean;
}

export interface MemberDetail extends Open {
  scoutid: string;
  firstname: string;
  lastname: string;
  photo_guid: string;
  dob: IsoDate;
  started: IsoDate;
  startedsection: IsoDate;
  created_date: string;
  last_accessed: string;
  patrolid: string;
  patrolleader: string;
  enddate: string | null;
  age: string;
  age_simple: string;
  sectionid: number;
  active: boolean;
  has_invitations: boolean;
  moving_on_date?: IsoDate;
  moving_on_section_name?: string;
}

export interface MemberTransfer extends Open {
  direction: string;
  member_id: number;
  firstname: string;
  lastname: string;
  type: string;
  date: IsoDate;
  section_id: number;
  section_name: { group: string; section: string };
  section_long: string;
  mode: string;
  id: string;
}

/** Fields settable with `members.updateField`. Dates are `yyyy-mm-dd`. */
export type MemberColumn = 'firstname' | 'lastname' | 'dob' | 'started' | 'startedsection' | 'patrolleader';

export interface MemberUpdateResult extends Open {
  ok: boolean;
  meta?: { last_updated?: string; last_updated_by_name?: string };
}

export interface NewMember {
  firstname: string;
  lastname: string;
  dob: IsoDate;
  /** Date started in this section. */
  startedsection: IsoDate;
  /** Date started Scouting. */
  started: IsoDate;
  termId: Id;
}

export interface NewMemberResult extends Open {
  result: string;
  out_of_term: boolean;
  scoutid: number;
  firstname: string;
  lastname: string;
}

/**
 * How much data `members.remove` keeps:
 * - `keepall` keep everything
 * - `keepcontact` keep name and core details
 * - `keepname` keep the name only
 * - `delete` remove personal details; initials replace names
 * - `erase` remove everything including names from history. Irreversible.
 */
export type MemberRemovalType = 'keepall' | 'keepcontact' | 'keepname' | 'delete' | 'erase';

export interface PatrolMember extends Open {
  scoutid: number;
  firstname: string;
  lastname: string;
  patrolid: number;
  patrolleader: string;
  patrol: string;
  patrol_role_level?: number;
  patrol_role_level_abbr?: string;
  patrol_role_level_label?: string;
  active: number | boolean;
  editable: boolean;
}

export interface Patrol extends Open {
  patrolid: string;
  sectionid: string;
  name: string;
  active: string;
  /** Points total, as a string. */
  points: string;
  members: PatrolMember[];
}

// ---------------------------------------------------------------- Custom data

/** Contact groups in custom data: 1 Primary 1, 2 Primary 2, 3 Emergency, 4 Doctor, 6 the member's own details. */
export type ContactGroupId = 1 | 2 | 3 | 4 | 6;

export type CustomDataGroup = OsmSchemas['CustomDataGroup'];
export type CustomDataColumn = OsmSchemas['CustomDataColumn'];

/** Well-known custom data column: Gender. */
export const GENDER_COLUMN_ID = 34;

// ---------------------------------------------------------------- Attendance

/** Observed values for the `present` field. */
export type AttendanceMark = 'Yes' | 'No' | 'Absent';

/** One register row. Each meeting date (`yyyy-mm-dd`) is a key whose value is the mark. */
export interface AttendanceRow extends Open {
  scoutid: number;
  firstname: string;
  lastname: string;
  patrolid: number;
  patrol: string;
  active: boolean;
  total?: number;
}

export interface AttendanceRegister extends ItemStore<AttendanceRow> {
  /** Meeting date → meeting title. */
  meetings: Record<IsoDate, string>;
  visitors: Record<string, unknown>;
  parent_rota: Record<string, unknown>;
}

export type AttendanceBadgeRequirement = OsmSchemas['AttendanceBadgeRequirement'];

// ---------------------------------------------------------------- Programme

export interface ProgrammeSummaryItem extends Open {
  eveningid: string;
  title: string;
  meetingdate: IsoDate;
  parentsrequired: string;
  parentsattendingcount: string;
  /** Present with `verbose`. */
  badges?: { name: string; img: string }[];
}

export type ProgrammeMeeting = OsmSchemas['ProgrammeMeeting'];

/** Fields that `programme.updateMeeting` can change. */
export interface ProgrammeMeetingParts {
  title?: string;
  notesforparents?: string;
  notesforhelpingparents?: string;
  parentsrequired?: string | number;
  prenotes?: string;
  games?: string;
  postnotes?: string;
  leaders?: string;
  meetingdate?: IsoDate;
  starttime?: string;
  endtime?: string;
  [key: string]: unknown;
}

// ---------------------------------------------------------------- Events

/** From `events.list()`. Costs are in pounds. */
export interface EventSummaryItem extends Open {
  eventid: string;
  name: string;
  /** `dd/mm/yyyy` */
  startdate: string;
  /** `yyyy-mm-dd` */
  startdate_g: IsoDate;
  enddate: string;
  starttime: string | null;
  endtime: string | null;
  cost: string;
  location: string;
  yes: number;
  yes_members: number;
  yes_yls: number;
  yes_leaders: number;
  reserved: number;
  no: number;
  invited: number;
}

export interface EventBasicDetails extends Open {
  name: string;
  location: string;
  start_date: IsoDate;
  start_time: string | null;
  end_date: IsoDate;
  end_time: string | null;
  /** Pounds. */
  cost: number;
  attendance_limit: number;
}

export interface EventAttendee extends Open {
  member_id: number;
  patrol_id: number;
  first_name: string;
  last_name: string;
  photo_guid: string;
  attending: string;
  emailable: boolean;
  details: unknown;
  age_at_start?: string;
}

export interface EventPaymentRow extends EventAttendee {
  payment: string;
  /** Pounds. */
  received_income: number;
  /** Pounds. */
  expected_income: number;
}

// ---------------------------------------------------------------- Badges

/** 1 challenge, 2 activity, 3 staged, 4 core. */
export type BadgeTypeId = 1 | 2 | 3 | 4;

export interface BadgeRecordRow extends Open {
  scoutid: number;
  firstname: string;
  lastname: string;
  completed: string;
  awarded: string;
  status: number;
}

export type BadgesByMember = NonNullable<OsmSchemas['BadgesByMemberResponse']['data']>[number];

// ---------------------------------------------------------------- Flexi-records

export interface FlexiRecordSummary extends Open {
  extraid: string;
  name: string;
}

export interface FlexiRecordStructure extends Open {
  extraid: string;
  sectionid: string;
  name: string;
  /** JSON string: `[{ id: 'f_1', name, width }]`. Use `parseFlexiColumns`. */
  config: string;
  archived: string;
  structure: OsmSchemas['GridStructure'];
}

/** A flexi-record row. Custom columns are keyed `f_1`, `f_2`, … */
export interface FlexiRecordRow extends Open {
  scoutid: string;
  firstname: string;
  lastname: string;
  patrolid: string;
}

// ---------------------------------------------------------------- Finance

/** Amounts in the accounting API are integer pence. */
export type Pence = number;

export interface FinancialYear extends Open {
  id: number;
  section_id: number;
  start_date: IsoDate;
  end_date: IsoDate;
  title: string;
  transaction_summary?: { total_income: Pence; total_expense: Pence };
}

export interface CashbookSplit extends Open {
  /** Present when editing an existing split. */
  id?: number;
  category_id: number;
  item_id: number;
  amount: Pence;
}

export interface CashbookTransaction extends Open {
  id: number;
  incrementing_id: number;
  section_id: number;
  date: IsoDate;
  description: string;
  bank_account_transaction_id: number | null;
  type: 'income' | 'expense';
  amount: Pence;
  categories: (CashbookSplit & { transaction_id?: number; category?: Record<string, unknown> })[];
}

export interface CashbookTransactionInput {
  description: string;
  type: 'income' | 'expense';
  date: IsoDate;
  /** Integer pence. */
  amount: Pence;
  /** Splits must sum to `amount`. */
  categories: CashbookSplit[];
  attachmentsId?: Id;
  bankAccountTransactionId?: Id;
}

export interface Paging {
  page?: number;
  perPage?: number;
}
