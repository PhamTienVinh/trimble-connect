const ROWS_PER_BLOCK = 64;

// Keep every row in the document so native scrolling, focus and find can reach it.
// The browser can defer layout and painting for blocks outside the viewport.
export function renderScrollBlocks(rows, renderRow) {
  if (rows.length <= ROWS_PER_BLOCK) return rows.map(renderRow).join("");
  const blocks = [];
  for (let start = 0; start < rows.length; start += ROWS_PER_BLOCK) {
    const block = rows.slice(start, start + ROWS_PER_BLOCK);
    const html = block.map((row, index) => renderRow(row, start + index)).join("");
    blocks.push(`<div class="scroll-block" style="--rows:${block.length}">${html}</div>`);
  }
  return blocks.join("");
}
