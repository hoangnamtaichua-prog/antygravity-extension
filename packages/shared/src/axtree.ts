export interface RawAxValue {
  type?: string;
  value?: unknown;
}

export interface RawAxProperty {
  name: string;
  value?: RawAxValue;
}

export interface RawAxNode {
  nodeId: string;
  ignored?: boolean;
  role?: RawAxValue;
  name?: RawAxValue;
  value?: RawAxValue;
  description?: RawAxValue;
  properties?: RawAxProperty[];
  childIds?: string[];
  backendDOMNodeId?: number;
}

export interface DomRectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CompactAxElement {
  ref: string;
  backendDOMNodeId?: number;
  role: string;
  name: string;
  value?: string;
  states: string[];
  rect?: DomRectBox;
  interactive: boolean;
}

export interface CompactAxSnapshot {
  url: string;
  title: string;
  viewport: { width: number; height: number; scrollX: number; scrollY: number };
  elements: CompactAxElement[];
  textTree: string;
  truncated: boolean;
}

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'option',
  'checkbox',
  'radio',
  'switch',
  'slider',
  'spinbutton',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'treeitem'
]);

const LANDMARK_OR_TEXT_ROLES = new Set([
  'heading',
  'StaticText',
  'img',
  'dialog',
  'alertdialog',
  'alert',
  'banner',
  'navigation',
  'main',
  'region',
  'table',
  'row',
  'cell',
  'columnheader',
  'listitem'
]);

const INTERESTING_PROPS = new Set([
  'focused',
  'disabled',
  'checked',
  'selected',
  'expanded',
  'required',
  'readonly',
  'level',
  'pressed'
]);

function strVal(v?: RawAxValue): string {
  if (!v || v.value === undefined || v.value === null) return '';
  return String(v.value).replace(/\s+/g, ' ').trim();
}

/**
 * Reduces a raw CDP Accessibility.getFullAXTree response + optional bounding boxes
 * into a compact, token-efficient element list & text tree with [e1]..[eN] references.
 */
export function buildCompactAxSnapshot(params: {
  url: string;
  title: string;
  viewport: { width: number; height: number; scrollX: number; scrollY: number };
  nodes: RawAxNode[];
  rectsByBackendId?: Map<number, DomRectBox>;
  interactiveOnly?: boolean;
  maxNodes?: number;
}): CompactAxSnapshot {
  const {
    url,
    title,
    viewport,
    nodes,
    rectsByBackendId = new Map(),
    interactiveOnly = false,
    maxNodes = 250
  } = params;

  const nodeMap = new Map<string, RawAxNode>();
  for (const n of nodes) {
    nodeMap.set(n.nodeId, n);
  }

  const elements: CompactAxElement[] = [];
  const lines: string[] = [];
  const visited = new Set<string>();
  let refCounter = 0;
  let truncated = false;

  const walk = (nodeId: string, depth: number): void => {
    if (elements.length >= maxNodes) {
      truncated = true;
      return;
    }
    if (visited.has(nodeId)) return;
    visited.add(nodeId);

    const node = nodeMap.get(nodeId);
    if (!node) return;

    const role = strVal(node.role) || 'unknown';
    const name = strVal(node.name);
    const value = strVal(node.value);
    const isInteractive = INTERACTIVE_ROLES.has(role);
    const isStructural = LANDMARK_OR_TEXT_ROLES.has(role);
    const rect =
      node.backendDOMNodeId !== undefined
        ? rectsByBackendId.get(node.backendDOMNodeId)
        : undefined;

    const states: string[] = [];
    for (const prop of node.properties ?? []) {
      if (!INTERESTING_PROPS.has(prop.name)) continue;
      const pv = prop.value?.value;
      if (pv === true) {
        states.push(prop.name);
      } else if (typeof pv === 'string' && pv !== 'false') {
        states.push(`${prop.name}=${pv}`);
      } else if (typeof pv === 'number') {
        states.push(`${prop.name}=${pv}`);
      }
    }

    const hasReadableContent = name.length > 0 || value.length > 0;
    const include =
      !node.ignored &&
      role !== 'RootWebArea' &&
      role !== 'none' &&
      role !== 'generic' &&
      (isInteractive || (!interactiveOnly && isStructural && hasReadableContent));

    // Skip StaticText nodes that simply duplicate a parent interactive node's name
    if (include) {
      refCounter += 1;
      const ref = `e${refCounter}`;
      const clippedName = name.length > 140 ? `${name.slice(0, 137)}...` : name;
      const clippedVal = value.length > 100 ? `${value.slice(0, 97)}...` : value;

      const el: CompactAxElement = {
        ref,
        backendDOMNodeId: node.backendDOMNodeId,
        role,
        name: clippedName,
        ...(clippedVal ? { value: clippedVal } : {}),
        states,
        ...(rect ? { rect } : {}),
        interactive: isInteractive
      };
      elements.push(el);

      const indent = '  '.repeat(Math.min(depth, 6));
      const stateSuffix = states.length > 0 ? ` {${states.join(', ')}}` : '';
      const valSuffix = clippedVal ? ` val=${JSON.stringify(clippedVal)}` : '';
      const namePart = clippedName ? ` ${JSON.stringify(clippedName)}` : '';
      const coordPart = rect
        ? ` @(${Math.round(rect.x + rect.width / 2)},${Math.round(rect.y + rect.height / 2)})`
        : '';
      lines.push(`${indent}[${ref}] ${role}${namePart}${valSuffix}${stateSuffix}${coordPart}`);
    }

    const nextDepth = include ? depth + 1 : depth;
    for (const childId of node.childIds ?? []) {
      if (elements.length >= maxNodes) {
        truncated = true;
        break;
      }
      walk(childId, nextDepth);
    }
  };

  if (nodes.length > 0) {
    walk(nodes[0].nodeId, 0);
  }

  return {
    url,
    title,
    viewport,
    elements,
    textTree: lines.join('\n'),
    truncated
  };
}
