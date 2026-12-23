/**
 * TRACE P3 (C2) · refiners: a second look at a page where the rules are
 * unsure. A refiner proposes replacement blocks for a scope of text runs; a
 * safety gate (gate.ts) checks the proposal; in shadow mode only a diagnostic
 * is recorded, so the output is unchanged. See the architecture doc, "精查器".
 */
import type { SourceBlock } from '../../types/models';
import type { StructureConfidence } from '../structureConfidence';

export type Rect = [number, number, number, number];

export interface RefineRun {
	sid: number;
	text: string;
	rect: Rect;
	fontSize?: number;
	bold?: boolean;
}

export interface RefineInput {
	pageIndex: number;
	pageWidth: number;
	pageHeight: number;
	/** The page's text runs, indexed by `sid` (the same ids blocks list in `sourceSpanIds`). */
	runs: readonly RefineRun[];
	/** The rules' blocks, in reading order. */
	blocks: readonly SourceBlock[];
	confidence: StructureConfidence;
	/** Runs the rules left out on purpose, with the reason (first reason per run). */
	drops?: readonly { sid: number; reason: string }[];
	/** TRACE 6.0 (C2): the page's painted line segments [x1, y1, x2, y2], user space (the plugin's legend segments). */
	segments?: readonly Rect[];
}

export interface RefineProposal {
	/**
	 * Runs the refiner takes over. Every block holding one of them is replaced by
	 * `blocks`; runs no block held may be taken in (a recovered table cell).
	 */
	scope: number[];
	/** The replacement, in reading order; it goes where the first replaced block stood. */
	blocks: SourceBlock[];
	/**
	 * When nothing is replaced (runs no block held): the page block the new
	 * blocks go before. Absent or unknown: after the page's own blocks.
	 */
	before?: string;
	note?: string;
}

export interface Refiner {
	id: string;
	/** Bumped whenever its output can change; part of the structure cache version (C5). */
	version: number;
	/** A cheap test on the rules' output: only pages it accepts are refined. */
	applies(input: RefineInput): boolean;
	/**
	 * One proposal, or several disjoint ones (TRACE 6.0 C2: a figure's labels
	 * interleaved in reading order with blocks it must not take). Each is gated on
	 * its own, against the blocks as the earlier ones left them.
	 */
	refine(input: RefineInput): RefineProposal | readonly RefineProposal[] | null;
}

/** A refiner that always answers with one proposal (or none). */
export interface SingleRefiner extends Refiner {
	refine(input: RefineInput): RefineProposal | null;
}

export type RefineMode = 'off' | 'shadow' | 'on';

export type RefineOutcome = 'not-applicable' | 'no-change' | 'rejected' | 'shadow-passed' | 'applied';

export interface RefineDiagnostic {
	refiner: string;
	version: number;
	pageIndex: number;
	outcome: RefineOutcome;
	/** Gate checks that failed (empty unless rejected). */
	violations: string[];
	/** Runs in scope, blocks replaced, blocks proposed. */
	scope: number;
	replaced: number;
	proposed: number;
	ms: number;
	note?: string;
}
