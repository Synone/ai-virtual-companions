/**
 * IELTS Speaking Simulation module (Phase 5).
 * A scripted examiner (Part 1 → Part 2 cue card → Part 3) with a separate
 * evaluator. Band scores are always labelled as AI estimates, not official scores.
 */

export type IeltsPart = 'part1' | 'part2-prep' | 'part2-talk' | 'part3' | 'finished';

export interface IeltsCriterionScore {
  band: number;
  explanation: string;
  evidence: string[];
}

export interface IeltsReport {
  fluencyAndCoherence: IeltsCriterionScore;
  lexicalResource: IeltsCriterionScore;
  grammaticalRangeAndAccuracy: IeltsCriterionScore;
  pronunciation: IeltsCriterionScore | null; // needs audio assessment
  overallBand: number;
  recommendations: string[];
  disclaimer: string;
}

export const IELTS_DISCLAIMER =
  'These are AI-generated estimates for practice only, not official IELTS scores.';
