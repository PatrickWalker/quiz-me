export const PRINCIPLES = [
  'failure-modes',
  'idempotency',
  'security-boundaries',
  'scale-tradeoffs',
  'state-ownership',
] as const;

export type Mode = 'advisory' | 'required';
export type Status = 'pass' | 'fail' | 'stale' | 'missing' | 'skipped';
export type ReasonCode =
  | 'missing'
  | 'invalid_receipt'
  | 'stale'
  | 'below_score'
  | 'too_few_questions'
  | 'skipped';

export interface ReceiptQuestion {
  id: string;
  principles: string[];
  question: string;
  hints: string[];
  rubric_hit: boolean[];
}

/** Committed under .quizme/receipts/<branch-slug>.json. Raw answers are never included. */
export interface Receipt {
  schema_version: 1;
  created_at: string;
  user: string;
  branch: string;
  base_ref: string;
  base_sha: string;
  code_sha: string;
  diff_hash: string;
  changed_files: string[];
  questions: ReceiptQuestion[];
}

export interface GateConfig {
  minScore: number;
  minQuestions: number;
  mode: Mode;
  /** Glob patterns. If every changed file matches one, the gate is skipped. */
  skipPaths: string[];
  /** Quiz only changes of at least this many changed lines (in non-skipped files). 0 = always. */
  minChangedLines: number;
}

export interface DiffInfo {
  diffHash: string;
  changedFiles: string[];
  /** Added + deleted lines per changed file (binary files count 0). */
  fileLines?: Record<string, number>;
}

export interface Reason {
  code: ReasonCode;
  message: string;
}

export interface PrincipleScore {
  questions: number;
  score: number;
}

export interface VerifyResult {
  status: Status;
  /** Mean of recomputed question scores, 0..1. 0 when there is no usable receipt. */
  score: number;
  questionCount: number;
  perPrinciple: Record<string, PrincipleScore>;
  reasons: Reason[];
  config: GateConfig;
  currentDiffHash: string;
  /** Where the receipt is expected, for the "what to do" hint. */
  receiptPath?: string;
  receipt?: { user: string; branch: string; createdAt: string; codeSha: string; diffHash: string };
}

export const DEFAULT_CONFIG: GateConfig = {
  minScore: 0.7,
  minQuestions: 3,
  mode: 'advisory',
  skipPaths: ['.quizme/**', '*.md'],
  minChangedLines: 0,
};
