/**
 * Page furniture: lines that repeat across the document at the same place
 * (running heads, page feet, side navigation). Pure.
 *
 * 5.4: moved out of documentStyle.ts so spanBlockBuilder.ts can use it without
 * importing documentStyle (which imports the builder: a runtime cycle).
 */

export interface FurnitureLine {
	/** furnitureKey(lineText) */
	key: string;
	/** 位置(各页的中位):x 左、y 中线、x 右。 */
	left: number;
	mid: number;
	right: number;
	/** 出现的页数。 */
	pages: number;
	/**
	 * 位置随页上下移动的侧栏项:当前章节展开子项时,下面的导航项整体下移(3165
	 * "References" 从 y168 移到 y137)。这类只比 key 与左边 x。
	 */
	anyY?: boolean;
}

/** 同一行在各页之间的比较键:小写、数字归一、空白折叠。 */
export function furnitureKey(text: string): string {
	const key = text.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
	// 5.1: a front-matter page number in roman numerals ("xvi", 3200) is the same
	// furniture as the arabic one at that position.
	return /^(?=[ivxlc])c{0,3}(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/.test(key) ? '#' : key;
}

/** 这一行(PDF 坐标)是不是全篇的固定元素。 */
export function isFurnitureLine(furniture: readonly FurnitureLine[] | undefined, text: string, rect: [number, number, number, number]): boolean {
	if (!furniture?.length) return false;
	const key = furnitureKey(text);
	if (!key) return false;
	const mid = (rect[1] + rect[3]) / 2;
	// x is not compared: running heads and feet alternate sides on facing pages
	// (3036: the foot sits left on even pages, right on odd ones).
	return furniture.some(f => f.key === key && (f.anyY ? Math.abs(f.left - rect[0]) <= FURNITURE_X : Math.abs(f.mid - mid) <= FURNITURE_Y));
}

export const FURNITURE_Y = 4;
export const FURNITURE_X = 3;
