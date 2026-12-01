import type { BlockType } from '../types/models';

export type SubjectKind = BlockType | 'reference' | 'formula-run' | 'furniture' | 'figure' | 'table-cell' | 'legend';
export interface Candidate {
  readonly kind: SubjectKind;
  readonly score: number; // heuristic evidence weight, NOT probability
  readonly reasons: readonly string[];
}
export interface Subject {
  readonly blockId: string;
  readonly candidates: readonly Candidate[];
  readonly selected: SubjectKind;
  readonly ambiguous: boolean;
}
