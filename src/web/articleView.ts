/**
 * TRACE 6.0 (iOS reading view) · the paper in one column, at a size to read.
 * What stands where is decided in article.ts; here it becomes a page of its
 * own beside the printed ones: the translation, its original folded out under
 * the paragraph at a tap, and the pictures cut from the page when they come near.
 */
import type { SourceBlock } from '../types/models';
import type { PageTranslationState } from '../translation/translationManager';
import { parseStyledSegments } from '../reader/styleRuns';
import { isMetadataBlock } from '../reader/metaFilter';
import type { ArticlePage, PdfBox } from './article';
import { startBox } from './articleOrder';
import { getString } from '../utils/l10n';

export interface ArticleHost {
	/** Draws a part of a page, `width` CSS px wide. */
	picture(page: number, box: PdfBox, width: number): Promise<HTMLCanvasElement | undefined>;
	/** The page's height and lower edge, in points. */
	size(page: number): { width: number; height: number; bottom: number };
	explain(page: number, id: string): Promise<{ label: string; text: string }[]>;
	retranslate(page: number, id: string): Promise<boolean>;
	/** The whole page once more: nothing of it came. */
	retryPage(page: number): void;
	/** The same place on the printed page. */
	showOnPage(page: number, fraction: number): void;
	/** A tap beside the text. */
	emptyTap(): void;
}

/** What the view says itself, in the app's language. */
const wording = () => ({
	explain: getString('papermirror-article-explain'),
	again: getString('papermirror-article-again'),
	onPage: getString('papermirror-article-on-page'),
	missing: getString('papermirror-article-missing'),
	busy: getString('papermirror-article-page-busy'),
	offline: getString('papermirror-article-page-offline'),
	pageFailed: getString('papermirror-article-page-failed'),
	retry: getString('papermirror-article-retry'),
	asPrinted: getString('papermirror-article-as-printed'),
	working: getString('papermirror-article-working'),
	failed: getString('papermirror-article-failed'),
	picture: getString('papermirror-article-picture')
});
type Words = ReturnType<typeof wording>;

/** One passage of a block: a block may hold several paragraphs, set apart by empty lines. */
export interface Passage {
	page: number;
	block: SourceBlock;
	part: number;
	parts: number;
}

export interface Paragraph {
	kind: 'title' | 'heading' | 'text' | 'caption' | 'reference';
	/** More than one where a sentence goes on in another column or on the next page. */
	passages: Passage[];
}

export type Entry = { kind: 'page'; page: number } | { kind: 'paragraph'; page: number; fraction: number; paragraph: Paragraph } | {
	kind: 'picture';
	page: number;
	fraction: number;
	box: PdfBox;
	whole: boolean;
};

const paragraphsOf = (text: string): string[] => text.split(/\n{2,}/).map(t => t.trim()).filter(Boolean);

/** A passage's own words in the translation of its block; a block whose paragraphs do not match is given whole to its first. */
export function passageText(p: Pick<Passage, 'part' | 'parts'>, translation: string | undefined): string | undefined {
	if (!translation?.trim()) return undefined;
	const parts = paragraphsOf(translation);
	if (parts.length === p.parts) return parts[p.part];
	return p.part === 0 ? parts.join('\n') : '';
}

/**
 * The first page begins with the paper's title. What is printed above it — the journal, its address, the kind of
 * article — follows after the page's text; the publisher's emblems up there are left out.
 */
function opening(page: ArticlePage, blocks: ReadonlyMap<string, SourceBlock>, largest: number): ArticlePage['items'] {
	const at = page.items.findIndex(i => i.kind === 'text' && i.type === 'title' && (blocks.get(i.id)?.fontSize ?? 0) >= largest - 0.5);
	if (at <= 0) return page.items;
	const title = blocks.get((page.items[at] as { id: string }).id), foot = title && startBox(title) ? -startBox(title)!.bottom : 0;
	const rest = page.items.slice(at).filter(i => i.kind === 'text' || i.box[1] < foot);
	return [...rest, ...page.items.slice(0, at).filter(i => i.kind === 'text').map(i => ({ ...i, type: 'caption' as const }))];
}

/** Words there is nothing to translate in: an address, a DOI, a running head. */
const plain = (p: Passage): boolean => isMetadataBlock(p.block.sourceText);

/** What a page that failed says, by the reason. */
export function pageFailure(code: string): 'busy' | 'offline' | 'pageFailed' {
	return code === 'RATE_LIMITED' ? 'busy' : code === 'NETWORK' || code === 'TIMEOUT' ? 'offline' : 'pageFailed';
}

/** The blocks of a page the service returned nothing for, as the laid-out page counts them. */
export function missingBlocks(state: Pick<PageTranslationState, 'blocks' | 'translations'>): string[] {
	return state.blocks.filter(b => b.translationMode !== 'preserve' && !isMetadataBlock(b.sourceText) && !state.translations.get(b.id)?.trim()).map(b => b.id);
}

/** The paper as a list of what comes one under the other. */
export function entriesOf(
	pages: readonly ArticlePage[],
	blocks: readonly (readonly SourceBlock[])[],
	size: (page: number) => { height: number; bottom: number }
): Entry[] {
	const out: Entry[] = [];
	const largest = Math.max(0, ...(blocks[0] ?? []).filter(b => b.type === 'title').map(b => b.fontSize ?? 0));
	/** The paragraph a block's last words are in. */
	const ends = new Map<string, Paragraph>();
	pages.forEach((page, i) => {
		const n = i + 1, byId = new Map((blocks[i] ?? []).map(b => [b.id, b])), { height, bottom } = size(n);
		const fraction = (top: number): number => Math.min(1, Math.max(0, 1 - (top - bottom) / Math.max(1, height)));
		if (n > 1) out.push({ kind: 'page', page: n });
		for (const item of n === 1 ? opening(page, byId, largest) : page.items) {
			if (item.kind === 'picture') {
				out.push({ kind: 'picture', page: n, fraction: fraction(item.box[3]), box: item.box, whole: page.whole });
				continue;
			}
			const block = byId.get(item.id);
			if (!block) continue;
			const texts = paragraphsOf(block.sourceText), box = startBox(block);
			const kind = item.type === 'title'
				? (n === 1 && (block.fontSize ?? 0) >= largest - 0.5 ? 'title' : 'heading')
				: item.type === 'heading'
				? 'heading'
				: item.type === 'caption'
				? 'caption'
				: item.reference
				? 'reference'
				: 'text';
			texts.forEach((_, part) => {
				const passage: Passage = { page: n, block, part, parts: texts.length };
				const before = part === 0 && kind === 'text' && item.joins !== undefined ? ends.get(item.joins) : undefined;
				if (before) {
					before.passages.push(passage);
					ends.set(item.id, before);
				}
				else {
					const paragraph: Paragraph = { kind, passages: [passage] };
					out.push({ kind: 'paragraph', page: n, fraction: box ? fraction(-box.top) : 0, paragraph });
					if (kind === 'text') ends.set(item.id, paragraph);
				}
			});
		}
	});
	// A page number between the halves of a sentence that goes on overleaf says nothing: only pages that show something keep theirs.
	return out.filter((e, i) => e.kind !== 'page' || (out[i + 1] && out[i + 1]!.kind !== 'page'));
}

interface Shown {
	el: HTMLElement;
	entry: Entry;
}
interface Row {
	el: HTMLElement;
	paragraph: Paragraph;
	main: HTMLElement;
	under?: HTMLElement;
	note?: HTMLElement;
}

export class ArticleView {
	readonly el: HTMLElement;
	private readonly words: Words = wording();
	private readonly shown: Shown[] = [];
	private readonly rows = new Map<string, Row[]>();
	private readonly states = new Map<number, { texts: Map<string, string>; settled: boolean; error?: string }>();
	private readonly drawn = new Map<HTMLElement, { canvas?: HTMLCanvasElement }>();
	private original = false;
	private width = 0;

	constructor(private readonly doc: Document, entries: readonly Entry[], private readonly host: ArticleHost) {
		this.el = doc.createElement('article');
		this.el.id = 'article';
		for (const entry of entries) {
			const el = entry.kind === 'page' ? this.pageMark(entry.page) : entry.kind === 'picture' ? this.picture(entry) : this.paragraph(entry.paragraph);
			this.el.appendChild(el);
			this.shown.push({ el, entry });
		}
		this.el.addEventListener('click', e => this.tapped(e));
	}

	private node(tag: string, cls: string, text?: string): HTMLElement {
		const n = this.doc.createElement(tag);
		n.className = cls;
		if (text !== undefined) n.textContent = text;
		return n;
	}

	private button(name: keyof Words, run: () => void): HTMLElement {
		const b = this.node('button', 'pm-a-button', this.words[name]);
		b.setAttribute('type', 'button');
		b.setAttribute('data-do', name);
		b.addEventListener('click', e => {
			e.stopPropagation();
			run();
		});
		return b;
	}

	private pageMark(page: number): HTMLElement {
		const el = this.node('p', 'pm-a-page', getString('papermirror-article-page', { page }));
		el.setAttribute('data-page', String(page));
		return el;
	}

	private picture(entry: Entry & { kind: 'picture' }): HTMLElement {
		const el = this.node('figure', entry.whole ? 'pm-a-picture pm-a-whole' : 'pm-a-picture'), [x1, y1, x2, y2] = entry.box;
		const frame = this.node('div', 'pm-a-frame');
		frame.setAttribute('role', 'img');
		frame.setAttribute('aria-label', this.words.picture);
		frame.style.aspectRatio = `${Math.max(1, x2 - x1)} / ${Math.max(1, y2 - y1)}`;
		// A line of formulas as large as the text around it, not blown up to the column.
		frame.style.width = `min(100%, ${Math.round((x2 - x1) * 1.7)}px)`;
		if (entry.whole) el.appendChild(this.node('p', 'pm-a-note', this.words.asPrinted));
		el.appendChild(frame);
		return el;
	}

	private paragraph(paragraph: Paragraph): HTMLElement {
		const tag = paragraph.kind === 'title' ? 'h1' : paragraph.kind === 'heading' ? 'h2' : 'p';
		const el = this.node('section', `pm-a-block pm-a-${paragraph.kind}`), main = this.node(tag, 'pm-a-main');
		el.appendChild(main);
		const row: Row = { el, paragraph, main };
		for (const p of paragraph.passages) this.rows.set(`${p.page}:${p.block.id}`, [...(this.rows.get(`${p.page}:${p.block.id}`) ?? []), row]);
		this.fill(row);
		return el;
	}

	private textsOf(row: Row, translated: boolean): string[] {
		return row.paragraph.passages.map(p => {
			if (!translated) return paragraphsOf(p.block.sourceText)[p.part] ?? '';
			return passageText(p, this.states.get(p.page)?.texts.get(p.block.id)) ?? '';
		}).filter(Boolean);
	}

	/** Set in the target language: every passage has its translation (one that is given with its first counts too). */
	private complete(row: Row): boolean {
		return row.paragraph.passages.every(p => passageText(p, this.states.get(p.page)?.texts.get(p.block.id)) !== undefined);
	}

	private write(el: HTMLElement, texts: readonly string[], source: boolean): void {
		el.replaceChildren();
		el.classList.toggle('pm-a-source', source);
		el.setAttribute('lang', source ? 'en' : 'zh');
		texts.forEach((text, i) => {
			// Two halves of a sentence: a space between words, none between Chinese characters.
			if (i && /[\w,;)]$/.test(texts[i - 1]!) && /^[\w(]/.test(text)) el.appendChild(this.doc.createTextNode(' '));
			for (const s of parseStyledSegments(text)) {
				if (!s.style) el.appendChild(this.doc.createTextNode(s.text));
				else el.appendChild(this.node(s.style === 'b' ? 'b' : 'i', '', s.text));
			}
		});
	}

	private fill(row: Row): void {
		const complete = this.complete(row), source = this.original || !complete;
		const texts = this.textsOf(row, !source);
		row.el.hidden = !texts.length;
		this.write(row.main, texts, source);
		// Not translated though its page is done: said here, and tried again here.
		const missing = !complete && !this.original && row.paragraph.kind !== 'reference' &&
			row.paragraph.passages.some(p => !plain(p) && this.states.get(p.page)?.settled && !this.states.get(p.page)!.texts.get(p.block.id)?.trim());
		row.note?.remove();
		row.note = undefined;
		// The whole page failed: said once, where it begins, and tried again as a page.
		const failed = missing ? row.paragraph.passages.find(p => this.states.get(p.page)?.error) : undefined;
		if (missing && (!failed || this.begins(row, failed.page))) {
			const note = this.node('div', 'pm-a-note');
			note.append(
				this.node('span', '', failed ? this.words[pageFailure(this.states.get(failed.page)!.error!)] : this.words.missing),
				this.button('retry', () => failed ? this.host.retryPage(failed.page) : void this.again(row))
			);
			row.note = note;
			row.main.after(note);
		}
		if (row.under) this.unfold(row);
	}

	/** The first paragraph of a page there is something to translate in. */
	private begins(row: Row, page: number): boolean {
		const first = this.shown.find(s =>
			s.entry.kind === 'paragraph' && s.entry.page === page && s.entry.paragraph.kind !== 'reference' &&
			s.entry.paragraph.passages.some(p => p.page === page && !plain(p))
		);
		return first?.el === row.el;
	}

	private unfold(row: Row): void {
		const under = row.under ?? this.node('div', 'pm-a-under');
		under.replaceChildren();
		if (this.complete(row)) {
			const other = this.node('p', 'pm-a-other');
			this.write(other, this.textsOf(row, this.original), !this.original);
			under.appendChild(other);
		}
		const doing = this.node('div', 'pm-a-actions');
		doing.append(
			this.button('explain', () => void this.explain(row)),
			this.button('again', () => void this.again(row)),
			this.button('onPage', () => {
				const at = this.shown.find(s => s.el === row.el)?.entry;
				if (at?.kind === 'paragraph') this.host.showOnPage(at.page, at.fraction);
			})
		);
		under.appendChild(doing);
		row.under = under;
		row.el.classList.add('pm-a-open');
		row.el.appendChild(under);
	}

	private fold(row: Row): void {
		row.under?.remove();
		row.under = undefined;
		row.el.classList.remove('pm-a-open');
	}

	private async explain(row: Row): Promise<void> {
		const first = row.paragraph.passages[0]!, under = row.under;
		if (!under) return;
		under.querySelector('.pm-a-explained')?.remove();
		const box = this.node('div', 'pm-a-explained', this.words.working);
		under.appendChild(box);
		try {
			const sections = await this.host.explain(first.page, first.block.id);
			box.textContent = '';
			for (const s of sections) {
				if (s.label) box.appendChild(this.node('b', '', s.label));
				box.appendChild(this.node('p', '', s.text));
			}
		}
		catch {
			box.textContent = this.words.failed;
		}
	}

	private async again(row: Row): Promise<void> {
		const buttons = [...row.el.querySelectorAll('button')];
		for (const b of buttons) b.disabled = true;
		const seen = new Set<string>(), results: boolean[] = [];
		for (const p of row.paragraph.passages) {
			if (seen.has(p.block.id)) continue;
			seen.add(p.block.id);
			results.push(await this.host.retranslate(p.page, p.block.id));
		}
		for (const b of buttons) b.disabled = false;
		if (results.some(ok => !ok)) {
			(row.note?.querySelector('span') ?? row.under?.appendChild(this.node('div', 'pm-a-explained')))?.replaceChildren(this.words.failed);
		}
	}

	private tapped(event: Event): void {
		const target = event.target as Element | null;
		// Words are being chosen: not a tap.
		if (this.doc.getSelection?.()?.toString()) return;
		const block = target?.closest?.('.pm-a-block'), row = block ? this.rowOf(block) : undefined;
		if (row) {
			if (target!.closest('.pm-a-under')) return;
			if (row.under) this.fold(row);
			else {
				this.unfold(row);
				this.reveal(row.under!);
			}
			return;
		}
		const picture = target?.closest?.('.pm-a-frame')?.parentElement, at = picture ? this.shown.find(s => s.el === picture)?.entry : undefined;
		if (at && at.kind !== 'page') this.host.showOnPage(at.page, at.fraction);
		else this.host.emptyTap();
	}

	/** What was folded out is seen whole, above the bar at the foot, if there is room for it. */
	private reveal(el: HTMLElement): void {
		const view = this.doc.defaultView;
		if (!view) return;
		const r = el.getBoundingClientRect(),
			foot = view.innerHeight - (parseFloat(view.getComputedStyle(this.doc.documentElement).getPropertyValue('--pm-bottom')) || 0);
		const over = r.bottom - foot, room = (el.parentElement?.getBoundingClientRect().top ?? 0) - this.top();
		if (over > 0 && room > 0) view.scrollBy({ top: Math.min(over + 12, room), behavior: 'smooth' });
	}

	private top(): number {
		return parseFloat(this.doc.defaultView?.getComputedStyle(this.doc.documentElement).getPropertyValue('--pm-top') ?? '') || 0;
	}

	/** Whatever changes above the line being read, that line stays where it is. */
	steady(change: () => void): void {
		const view = this.doc.defaultView, top = this.top();
		const at = view && this.el.isConnected ? this.shown.find(s => s.el.getBoundingClientRect().bottom > top) : undefined,
			before = at?.el.getBoundingClientRect().top ?? 0;
		change();
		if (!at || !view || view.scrollY < 10) return;
		const moved = at.el.getBoundingClientRect().top - before;
		// The paragraph at the top itself may grow downwards; it is what lies above that must not push.
		if (Math.abs(moved) > 0.5) view.scrollBy(0, moved);
	}

	/** A page's translation as far as it has come. `settled`: nothing more is on its way. */
	translated(state: PageTranslationState, settled: boolean): void {
		const page = state.pageIndex + 1, error = state.status === 'error' ? state.error?.code ?? 'UNKNOWN' : undefined, known = this.states.get(page);
		if (!state.translations.size && state.status !== 'done') {
			// Nothing came: the page failed, or it is being tried again. What it had, it keeps.
			if (!error && !known?.error) return;
			this.states.set(page, { texts: known?.texts ?? new Map(), settled: !!error, ...(error ? { error } : {}) });
			this.steady(() => this.shown.forEach(s => {
				if (s.entry.kind !== 'paragraph' || s.entry.paragraph.passages.every(p => p.page !== page)) return;
				this.fill(this.rowOf(s.el)!);
			}));
			return;
		}
		const before = this.states.get(page)?.texts, // The full texts: one shortened to fit the printed page is not wanted here, where there is room.
			texts = new Map(state.translations);
		this.states.set(page, { texts, settled });
		const changed = new Set<Row>();
		for (const b of state.blocks) {
			if (settled || before?.get(b.id) !== texts.get(b.id)) { for (const row of this.rows.get(`${page}:${b.id}`) ?? []) changed.add(row); }
		}
		if (changed.size) this.steady(() => changed.forEach(row => this.fill(row)));
	}

	private rowOf(el: Element): Row | undefined {
		return [...this.rows.values()].flat().find(r => r.el === el);
	}

	/** How many of a page's paragraphs have their translation. */
	tally(page: number): { placed: number; missing: number } {
		const rows = new Set([...this.rows].filter(([k]) => k.startsWith(`${page}:`)).flatMap(([, r]) => r)), out = { placed: 0, missing: 0 };
		for (const row of rows) {
			if (this.complete(row) || (row.paragraph.kind !== 'reference' && !row.paragraph.passages.every(plain))) {
				out[this.complete(row) ? 'placed' : 'missing']++;
			}
		}
		return out;
	}

	showOriginal(on: boolean): void {
		if (on === this.original) return;
		this.original = on;
		this.steady(() => new Set([...this.rows.values()].flat()).forEach(row => this.fill(row)));
	}

	/** The place at the top of the view (under the bars). */
	place(offset = 0): { page: number; fraction: number } {
		const line = this.top() + offset;
		const i = this.shown.findIndex(s => !s.el.hidden && s.el.getBoundingClientRect().bottom > line), at = this.shown[i < 0 ? this.shown.length - 1 : i];
		if (!at) return { page: 1, fraction: 0 };
		return { page: at.entry.page, fraction: at.entry.kind === 'page' ? 0 : at.entry.fraction };
	}

	/** A paragraph jumped to, marked for a moment. */
	flash(page: number, id: string): void {
		for (const row of this.rows.get(`${page}:${id}`) ?? []) {
			row.el.classList.add('pm-flash-text');
			setTimeout(() => row.el.classList.remove('pm-flash-text'), 1600);
		}
	}

	goTo(page: number, fraction = 0): void {
		const on = this.shown.filter(s => s.entry.page === page && !s.el.hidden);
		let best = on[0] ?? this.shown.find(s => s.entry.page >= page) ?? this.shown[this.shown.length - 1];
		if (fraction > 0) {
			let gap = Infinity;
			for (const s of on) {
				if (s.entry.kind === 'page') continue;
				const d = Math.abs(s.entry.fraction - fraction);
				if (d < gap) [gap, best] = [d, s];
			}
		}
		const view = this.doc.defaultView;
		if (!best || !view) return;
		view.scrollTo(0, page <= 1 && fraction === 0 ? 0 : Math.max(0, view.scrollY + best.el.getBoundingClientRect().top - this.top() - 12));
	}

	/** Pictures within a screen and a half of the view are drawn; those far off let their pixels go. */
	pictures(): void {
		const view = this.doc.defaultView;
		if (!view) return;
		for (const { el, entry } of this.shown) {
			if (entry.kind !== 'picture') continue;
			const frame = el.querySelector<HTMLElement>('.pm-a-frame')!, r = frame.getBoundingClientRect(), have = this.drawn.get(frame);
			const off = r.bottom < 0 ? -r.bottom : r.top > view.innerHeight ? r.top - view.innerHeight : 0;
			if (off > view.innerHeight * 3 && have?.canvas) {
				have.canvas.width = have.canvas.height = 0;
				have.canvas.remove();
				this.drawn.delete(frame);
			}
			else if (!have && off < view.innerHeight * 1.5 && r.width > 0) {
				const slot: { canvas?: HTMLCanvasElement } = {};
				this.drawn.set(frame, slot);
				void this.host.picture(entry.page, entry.box, r.width).then(canvas => {
					if (!canvas || this.drawn.get(frame) !== slot) return;
					slot.canvas = canvas;
					frame.replaceChildren(canvas);
				}, () => this.drawn.delete(frame));
			}
		}
	}

	/** The column has another width: the pictures are drawn for it anew. */
	resized(): void {
		const width = this.el.clientWidth;
		if (Math.abs(width - this.width) < 2) return this.pictures();
		this.width = width;
		for (const { canvas } of this.drawn.values()) {
			if (!canvas) continue;
			canvas.width = canvas.height = 0;
			canvas.remove();
		}
		this.drawn.clear();
		this.pictures();
	}
}
