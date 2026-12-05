import {
  buildCompactAxSnapshot,
  type CompactAxElement,
  type DomRectBox,
  type RawAxNode
} from '@antigravity-muse/shared';

export interface CachedTabElements {
  byRef: Map<string, CompactAxElement>;
}

const KEY_CODES: Record<string, { code: string; keyCode: number; text?: string }> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
  Space: { code: 'Space', keyCode: 32, text: ' ' },
  ' ': { code: 'Space', keyCode: 32, text: ' ' }
};

export async function cdp<T = unknown>(
  tabId: number,
  method: string,
  params?: Record<string, unknown>
): Promise<T> {
  return (await chrome.debugger.sendCommand({ tabId }, method, params)) as T;
}

export async function enableCdpDomains(tabId: number): Promise<void> {
  await Promise.all([
    cdp(tabId, 'Page.enable'),
    cdp(tabId, 'DOM.enable'),
    cdp(tabId, 'Accessibility.enable'),
    cdp(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {})
  ]);
}

export async function getViewportMetrics(tabId: number): Promise<{
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
  url: string;
  title: string;
}> {
  const res = await cdp<{
    result?: {
      value?: {
        width: number;
        height: number;
        scrollX: number;
        scrollY: number;
        url: string;
        title: string;
      };
    };
  }>(tabId, 'Runtime.evaluate', {
    expression: `({
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: Math.round(window.scrollX),
      scrollY: Math.round(window.scrollY),
      url: location.href,
      title: document.title
    })`,
    returnByValue: true
  });

  return (
    res.result?.value ?? {
      width: 1280,
      height: 800,
      scrollX: 0,
      scrollY: 0,
      url: '',
      title: ''
    }
  );
}

export async function captureCompactAxTree(
  tabId: number,
  options: { interactiveOnly?: boolean; maxNodes?: number } = {}
): Promise<{
  snapshot: ReturnType<typeof buildCompactAxSnapshot>;
  elementMap: Map<string, CompactAxElement>;
}> {
  const [{ nodes }, viewport] = await Promise.all([
    cdp<{ nodes: RawAxNode[] }>(tabId, 'Accessibility.getFullAXTree'),
    getViewportMetrics(tabId)
  ]);

  // First pass without rects to identify which backendDOMNodeIds matter
  const initial = buildCompactAxSnapshot({
    url: viewport.url,
    title: viewport.title,
    viewport: {
      width: viewport.width,
      height: viewport.height,
      scrollX: viewport.scrollX,
      scrollY: viewport.scrollY
    },
    nodes,
    interactiveOnly: options.interactiveOnly,
    maxNodes: options.maxNodes
  });

  const rectsByBackendId = new Map<number, DomRectBox>();
  const backendIds = initial.elements
    .map((e) => e.backendDOMNodeId)
    .filter((id): id is number => typeof id === 'number');

  // Resolve bounding boxes in small concurrent batches
  const BATCH = 20;
  for (let i = 0; i < backendIds.length; i += BATCH) {
    const slice = backendIds.slice(i, i + BATCH);
    await Promise.all(
      slice.map(async (backendNodeId) => {
        try {
          const box = await cdp<{ quads?: number[][] }>(tabId, 'DOM.getContentQuads', {
            backendNodeId
          });
          const quad = box.quads?.[0];
          if (quad && quad.length >= 8) {
            const xs = [quad[0], quad[2], quad[4], quad[6]];
            const ys = [quad[1], quad[3], quad[5], quad[7]];
            const minX = Math.min(...xs);
            const maxX = Math.max(...xs);
            const minY = Math.min(...ys);
            const maxY = Math.max(...ys);
            const width = maxX - minX;
            const height = maxY - minY;
            if (width > 0 && height > 0) {
              rectsByBackendId.set(backendNodeId, {
                x: minX,
                y: minY,
                width,
                height
              });
            }
          }
        } catch {
          // Element may be hidden or off-DOM
        }
      })
    );
  }

  const snapshot = buildCompactAxSnapshot({
    url: viewport.url,
    title: viewport.title,
    viewport: {
      width: viewport.width,
      height: viewport.height,
      scrollX: viewport.scrollX,
      scrollY: viewport.scrollY
    },
    nodes,
    rectsByBackendId,
    interactiveOnly: options.interactiveOnly,
    maxNodes: options.maxNodes
  });

  const elementMap = new Map<string, CompactAxElement>();
  for (const el of snapshot.elements) {
    elementMap.set(el.ref, el);
  }

  return { snapshot, elementMap };
}

export async function resolveElementCenter(
  tabId: number,
  element: CompactAxElement
): Promise<{ x: number; y: number }> {
  if (element.backendDOMNodeId !== undefined) {
    try {
      await cdp(tabId, 'DOM.scrollIntoViewIfNeeded', {
        backendNodeId: element.backendDOMNodeId
      });
      const box = await cdp<{ quads?: number[][] }>(tabId, 'DOM.getContentQuads', {
        backendNodeId: element.backendDOMNodeId
      });
      const quad = box.quads?.[0];
      if (quad && quad.length >= 8) {
        const x = (quad[0] + quad[2] + quad[4] + quad[6]) / 4;
        const y = (quad[1] + quad[3] + quad[5] + quad[7]) / 4;
        return { x, y };
      }
    } catch {
      // Fall back to cached rect
    }
  }
  if (element.rect) {
    return {
      x: element.rect.x + element.rect.width / 2,
      y: element.rect.y + element.rect.height / 2
    };
  }
  throw new Error(`Element "${element.ref}" has no screen coordinates. Run browser_get_ax_tree again.`);
}

export async function dispatchClick(
  tabId: number,
  x: number,
  y: number,
  button: 'left' | 'right' | 'middle' = 'left',
  clickCount = 1
): Promise<void> {
  await cdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x,
    y
  });
  for (let i = 1; i <= clickCount; i++) {
    await cdp(tabId, 'Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button,
      clickCount: i
    });
    await cdp(tabId, 'Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button,
      clickCount: i
    });
  }
}

export async function dispatchKeyPress(
  tabId: number,
  key: string,
  modifiers: Array<'Alt' | 'Control' | 'Meta' | 'Shift'> = []
): Promise<void> {
  let mask = 0;
  if (modifiers.includes('Alt')) mask |= 1;
  if (modifiers.includes('Control')) mask |= 2;
  if (modifiers.includes('Meta')) mask |= 4;
  if (modifiers.includes('Shift')) mask |= 8;

  const known = KEY_CODES[key];
  const code = known?.code ?? (key.length === 1 ? `Key${key.toUpperCase()}` : key);
  const keyCode = known?.keyCode ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
  const text = known?.text ?? (key.length === 1 && mask === 0 ? key : undefined);

  await cdp(tabId, 'Input.dispatchKeyEvent', {
    type: text ? 'keyDown' : 'rawKeyDown',
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
    modifiers: mask,
    ...(text ? { text, unmodifiedText: text } : {})
  });

  await cdp(tabId, 'Input.dispatchKeyEvent', {
    type: 'keyUp',
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
    modifiers: mask
  });
}

export async function dispatchInsertText(tabId: number, text: string): Promise<void> {
  await cdp(tabId, 'Input.insertText', { text });
}

export interface UploadFileResult {
  uploaded: true;
  tabId: number;
  fileCount: number;
  files: string[];
  matchedCount: number;
  index: number;
  inputName: string;
  inputId: string;
  inputAccept: string;
}

export async function setFileInputFiles(
  tabId: number,
  files: string[],
  options: {
    backendDOMNodeId?: number;
    selector?: string;
    index?: number;
  } = {}
): Promise<UploadFileResult> {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('At least one local file path is required.');
  }

  let backendNodeId = options.backendDOMNodeId;
  let matchedCount = 1;
  let resolvedIndex = 0;
  let inputName = '';
  let inputId = '';
  let inputAccept = '';
  let remoteObjectId: string | undefined;

  try {
    if (backendNodeId !== undefined) {
      const described = await cdp<{
        node?: { nodeName?: string; attributes?: string[] };
      }>(tabId, 'DOM.describeNode', { backendNodeId });
      const nodeName = (described.node?.nodeName || '').toUpperCase();
      const attrs = described.node?.attributes || [];
      const attrMap = new Map<string, string>();
      for (let i = 0; i + 1 < attrs.length; i += 2) {
        attrMap.set(attrs[i].toLowerCase(), attrs[i + 1]);
      }
      if (nodeName !== 'INPUT' || (attrMap.get('type') || '').toLowerCase() !== 'file') {
        throw new Error(
          `Element is <${nodeName.toLowerCase() || 'unknown'}> (type="${attrMap.get('type') || ''}"), not <input type="file">. Omit elementId or pass a CSS selector targeting the file input.`
        );
      }
      inputName = attrMap.get('name') || '';
      inputId = attrMap.get('id') || '';
      inputAccept = attrMap.get('accept') || '';
    } else {
      const selector = options.selector?.trim() || 'input[type="file"]';
      const reqIndex = typeof options.index === 'number' ? options.index : 0;

      const evalExpr = `(() => {
        const sel = ${JSON.stringify(selector)};
        const reqIdx = ${JSON.stringify(reqIndex)};
        const matches = [];
        const seen = new Set();
        function walk(root, depth) {
          if (!root || depth > 25) return;
          if (root.querySelectorAll) {
            let found = [];
            try { found = root.querySelectorAll(sel); } catch { found = []; }
            for (const el of found) {
              if (!seen.has(el)) {
                seen.add(el);
                matches.push(el);
              }
            }
            for (const el of root.querySelectorAll('*')) {
              if (el.shadowRoot) walk(el.shadowRoot, depth + 1);
              if (el.tagName === 'IFRAME') {
                try {
                  if (el.contentDocument) walk(el.contentDocument, depth + 1);
                } catch {}
              }
            }
          }
        }
        walk(document, 0);
        if (matches.length === 0) return null;
        const idx = reqIdx < 0 ? matches.length + reqIdx : reqIdx;
        if (idx < 0 || idx >= matches.length) return null;
        return matches[idx];
      })()`;

      const countExpr = `(() => {
        const sel = ${JSON.stringify(selector)};
        const matches = [];
        const seen = new Set();
        function walk(root, depth) {
          if (!root || depth > 25) return;
          if (root.querySelectorAll) {
            let found = [];
            try { found = root.querySelectorAll(sel); } catch { found = []; }
            for (const el of found) {
              if (!seen.has(el)) {
                seen.add(el);
                matches.push({
                  tag: el.tagName,
                  type: el.type || '',
                  name: el.name || '',
                  id: el.id || '',
                  accept: el.accept || ''
                });
              }
            }
            for (const el of root.querySelectorAll('*')) {
              if (el.shadowRoot) walk(el.shadowRoot, depth + 1);
              if (el.tagName === 'IFRAME') {
                try {
                  if (el.contentDocument) walk(el.contentDocument, depth + 1);
                } catch {}
              }
            }
          }
        }
        walk(document, 0);
        return matches;
      })()`;

      const [evalRes, metaRes] = await Promise.all([
        cdp<{
          result?: { objectId?: string; subtype?: string; type?: string };
          exceptionDetails?: { text?: string };
        }>(tabId, 'Runtime.evaluate', {
          expression: evalExpr,
          returnByValue: false
        }),
        cdp<{
          result?: {
            value?: Array<{ tag: string; type: string; name: string; id: string; accept: string }>;
          };
        }>(tabId, 'Runtime.evaluate', {
          expression: countExpr,
          returnByValue: true
        })
      ]);

      if (evalRes.exceptionDetails) {
        throw new Error(evalRes.exceptionDetails.text || 'Failed to query file input');
      }

      const list = metaRes.result?.value || [];
      matchedCount = list.length;
      resolvedIndex = reqIndex < 0 ? matchedCount + reqIndex : reqIndex;

      remoteObjectId = evalRes.result?.objectId;
      if (!remoteObjectId || evalRes.result?.subtype === 'null') {
        throw new Error(
          `No file input matched selector "${selector}" at index ${reqIndex} (found ${matchedCount} matching element(s)).`
        );
      }

      const matchedMeta = list[resolvedIndex];
      if (matchedMeta) {
        inputName = matchedMeta.name || '';
        inputId = matchedMeta.id || '';
        inputAccept = matchedMeta.accept || '';
        if (matchedMeta.tag.toUpperCase() !== 'INPUT' || matchedMeta.type.toLowerCase() !== 'file') {
          throw new Error(
            `Matched element for "${selector}" at index ${resolvedIndex} is <${matchedMeta.tag.toLowerCase()} type="${matchedMeta.type}">, not <input type="file">.`
          );
        }
      }

      const described = await cdp<{ node?: { backendNodeId?: number } }>(
        tabId,
        'DOM.describeNode',
        { objectId: remoteObjectId }
      );
      backendNodeId = described.node?.backendNodeId;
      if (backendNodeId === undefined) {
        throw new Error(`Could not resolve backendNodeId for selector "${selector}".`);
      }
    }

    await cdp(tabId, 'DOM.setFileInputFiles', {
      files,
      backendNodeId
    });

    return {
      uploaded: true,
      tabId,
      fileCount: files.length,
      files,
      matchedCount,
      index: resolvedIndex,
      inputName,
      inputId,
      inputAccept
    };
  } finally {
    if (remoteObjectId) {
      await cdp(tabId, 'Runtime.releaseObject', { objectId: remoteObjectId }).catch(() => {});
    }
  }
}
