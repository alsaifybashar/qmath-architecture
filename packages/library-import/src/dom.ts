import type { DefaultTreeAdapterTypes as Tree } from 'parse5';

export type Node = Tree.ChildNode;
export type Element = Tree.Element;

export const isElement = (node: Node): node is Element => 'tagName' in node;

export const attr = (el: Element, name: string): string | undefined => el.attrs.find((a) => a.name === name)?.value;

/** `div.para.logical`: how the converter names a kind of element. */
export const kindOf = (el: Element): string => [el.tagName, ...(attr(el, 'class') ?? '').split(/\s+/).filter(Boolean)].join('.');

export function* elementsOf(node: { childNodes: Node[] }): Generator<Element> {
  for (const child of node.childNodes) {
    if (!isElement(child)) continue;
    yield child;
    yield* elementsOf(child);
  }
}

export function textOf(node: Node): string {
  if ('value' in node) return node.value;
  return 'childNodes' in node ? node.childNodes.map(textOf).join('') : '';
}

export function find(root: { childNodes: Node[] }, test: (el: Element) => boolean): Element | undefined {
  for (const el of elementsOf(root)) if (test(el)) return el;
  return undefined;
}

export const escape = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const escapeAttr = (text: string): string => escape(text).replaceAll('"', '&quot;');
