// Block-built articles (BBC and similar): the story is a run of sibling blocks such as
// data-block="text" / "subheadline" / "image", or data-component="text-block" / ...
// Readability scores each block separately and can drop everything after an image, so when a page
// has these blocks, they are read directly in page order.
import type { SegmentBuilder } from './segment-builder.ts';
import { textOf } from './text.ts';

export const BLOCK = '[data-block], [data-component$="-block"]';
const TEXT_BLOCK = '[data-block="text"], [data-component="text-block"]';

/** Reads the page's blocks. Adds nothing if the page isn't built this way. */
export function addBlockArticle(doc: Document, builder: SegmentBuilder): void {
  const texts = [...doc.querySelectorAll(TEXT_BLOCK)];
  if (texts.length < 2) return;
  const root = commonAncestor(texts) ?? doc.body;
  for (const block of root.querySelectorAll(BLOCK)) {
    const isOutermost = !block.parentElement?.closest(BLOCK);
    if (isOutermost) addBlock(block, builder);
  }
}

function addBlock(block: Element, builder: SegmentBuilder): void {
  const kind = (block.getAttribute('data-block') || block.getAttribute('data-component') || '').replace(
    /-block$/,
    '',
  );
  if (kind === 'headline') builder.addHeading(textOf(block), 1);
  else if (kind === 'subheadline' || kind === 'crosshead') builder.addHeading(textOf(block), 2);
  else if (kind === 'text' || kind === 'quote' || kind.endsWith('list')) builder.addContents(block);
  else if (kind === 'image') builder.addCaption('Figure', block.querySelector('figcaption'));
  // Bylines, metadata, media, links and promos are not read.
}

function commonAncestor(nodes: Element[]): Element | null {
  let ancestor = nodes[0]?.parentElement ?? null;
  while (ancestor && !nodes.every((node) => ancestor!.contains(node))) ancestor = ancestor.parentElement;
  return ancestor;
}
