export const REPUTATION_THRESHOLD_CONFIG_KEY =
  'reputation_no_response_threshold_k';
export const DEFAULT_REPUTATION_THRESHOLD_K = 3;
export const MIN_REPUTATION_THRESHOLD_K = 3;
export const MAX_REPUTATION_THRESHOLD_K = 5;
export const REPUTATION_MIN_SCORE = 0;
export const REPUTATION_MAX_SCORE = 5;
export const REPUTATION_DEFAULT_SCORE = 5;
export const REPUTATION_DEDUCTION_STEP = 0.1;

/**
 * DB row of `reputation_events` (numeric columns come back as strings from `pg`).
 */
export interface ReputationEventRow {
  id: string;
  seller_id: string;
  report_cycle_key: string;
  delta: string | number;
  before_score: string | number;
  after_score: string | number;
  reason: string;
  created_at: Date | string;
}

/**
 * Eligible `NO_RESPONSE` report not yet attached to a reputation cycle.
 */
export interface EligibleNoResponseReportRow {
  id: string;
  seller_id: string;
  created_at: Date | string;
}

/**
 * Locked seller row inside a transaction (`users ... FOR UPDATE`).
 */
export interface SellerReputationRow {
  id: string;
  reputation_score: string | number;
  no_response_count: number;
  verification_status: string;
}

/**
 * OpenAPI v1.2 #/components/schemas/ReputationEvent (additionalProperties: false).
 */
export interface ReputationEventResponse {
  id: string;
  sellerId: string;
  reportCycleKey: string;
  delta: number;
  beforeScore: number;
  afterScore: number;
  reason: string;
  createdAt: string;
}

/**
 * Summary of one evaluation run of the reputation engine.
 */
export interface ReputationEvaluationSummary {
  thresholdK: number;
  sellersEvaluated: number;
  eventsCreated: number;
  reportsLinked: number;
  cyclesSkippedIdempotent: number;
  /**
   * `true` when the candidate query returned a full batch, i.e. another batch
   * may still hold work. Lets the job stop without an extra DB round-trip.
   */
  hasMoreCandidates: boolean;
}

export interface ReputationEvaluationJobSummary
  extends ReputationEvaluationSummary {
  skippedDueToLock: boolean;
}
