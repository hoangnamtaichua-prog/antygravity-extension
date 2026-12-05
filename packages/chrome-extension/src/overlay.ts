import type { TakeoverMode } from '@antigravity-muse/shared';

export interface OverlayStatePayload {
  mode: TakeoverMode;
  activity: string;
  note?: string | null;
  agentName?: string;
}

export interface PointerEventPayload {
  kind: 'move' | 'down' | 'up';
  x: number;
  y: number;
}

const OVERLAY_KEY = '__agyMuseOverlay';

const OVERLAY_CSS = `
:host {
  --ease: cubic-bezier(.22, 1, .36, 1);
  --morph: .44s;
  --frame-w: 5px;
  --frame-color: #0b0d12;
  --notch-color: #0b0d12;
  --accent: #3b82f6;
  --accent-glow: #38bdf8;
  --font: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
}

.root {
  --glow: drop-shadow(0 0 3px color-mix(in srgb, var(--accent-glow) 85%, transparent))
          drop-shadow(0 0 12px color-mix(in srgb, var(--accent) 65%, transparent));
  position: fixed;
  inset: 0;
  opacity: 1;
  pointer-events: none;
  font: 400 13px/18px var(--font);
  color: #f8fafc;
  user-select: none;
  transition: opacity .2s ease;
}

.root[data-mode="hidden"] {
  opacity: 0;
  visibility: hidden;
}

.shield {
  display: none;
  position: absolute;
  inset: 0;
  pointer-events: auto;
  cursor: pointer;
}

.root[data-armed="true"] .shield {
  display: block;
}

.root[data-agent-busy="true"] .shield {
  pointer-events: none;
}

.frame {
  position: absolute;
  inset: 0;
  filter: var(--glow);
  transition: filter var(--morph) var(--ease);
}

.root[data-shape="pill"] .frame {
  filter: drop-shadow(0 0 0 transparent);
}

.bar {
  position: absolute;
  background: var(--frame-color);
  transition: width var(--morph) var(--ease), height var(--morph) var(--ease), opacity var(--morph) var(--ease);
}
.bar.top { inset: 0 0 auto 0; height: var(--frame-w); }
.bar.bottom { inset: auto 0 0 0; height: var(--frame-w); }
.bar.left { inset: 0 auto 0 0; width: var(--frame-w); }
.bar.right { inset: 0 0 0 auto; width: var(--frame-w); }

.root[data-shape="pill"] .bar {
  opacity: 0.35;
}
.root[data-shape="pill"] .bar.top,
.root[data-shape="pill"] .bar.bottom {
  height: 2px;
}
.root[data-shape="pill"] .bar.left,
.root[data-shape="pill"] .bar.right {
  width: 2px;
}

.notch {
  position: absolute;
  top: 0;
  left: 50%;
  transform: translate(-50%, 0);
  min-width: 240px;
  max-width: calc(100vw - 48px);
  height: 40px;
  padding: 4px 12px 2px 10px;
  box-sizing: border-box;
  border-radius: 0 0 16px 16px;
  background: var(--notch-color);
  display: flex;
  align-items: center;
  gap: 9px;
  pointer-events: auto;
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.38);
  transition: transform var(--morph) var(--ease), border-radius var(--morph) var(--ease), padding var(--morph) var(--ease);
}

.root[data-shape="pill"] .notch {
  transform: translate(-50%, 12px);
  border-radius: 999px;
  padding: 4px 10px;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.14), 0 8px 20px rgba(0, 0, 0, 0.42);
}

.avatar {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  flex: none;
  background: linear-gradient(135deg, #2563eb, #06b6d4);
  display: grid;
  place-items: center;
  font-weight: 700;
  font-size: 12px;
  color: #fff;
  cursor: pointer;
  border: 0;
  padding: 0;
}

.avatar:hover {
  box-shadow: 0 0 0 2px var(--accent-glow);
}

.content {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.name {
  font-weight: 600;
  white-space: nowrap;
}

.activity {
  color: rgba(248, 250, 252, 0.72);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 260px;
}

.root[data-mode="waiting"] .activity {
  color: #fbbf24;
  font-weight: 500;
}

.btn {
  border: 0;
  border-radius: 999px;
  height: 26px;
  padding: 0 12px;
  font: 500 12px/1 var(--font);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.btn-done {
  background: var(--accent);
  color: #fff;
}
.btn-done:hover {
  filter: brightness(1.1);
}

.btn-disconnect {
  background: #ef4444;
  color: #fff;
}

.btn-cancel {
  background: rgba(255, 255, 255, 0.14);
  color: #f8fafc;
}

.btn-close {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 0;
  background: transparent;
  color: rgba(255, 255, 255, 0.65);
  cursor: pointer;
  display: grid;
  place-items: center;
  font-size: 15px;
  line-height: 1;
  padding: 0;
  flex: none;
}

.btn-close:hover {
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
}

.hint {
  position: fixed;
  top: 0;
  left: 0;
  transform: translate(-50%, 16px);
  background: rgba(15, 23, 42, 0.92);
  color: #fff;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 999px;
  padding: 5px 11px;
  font: 500 12px/16px var(--font);
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  transition: opacity .12s ease;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
}

.root[data-hint="true"] .hint {
  opacity: 1;
}

.cursor {
  position: fixed;
  top: 0;
  left: 0;
  pointer-events: none;
  opacity: 0;
  transition: transform 80ms linear, opacity .18s ease;
}

.cursor[data-shown="true"] {
  opacity: 1;
}

.cursor[data-pressed="true"] svg {
  transform: scale(0.76);
}

.cursor svg {
  width: 22px;
  height: 22px;
  transform-origin: 2px 2px;
  transition: transform 90ms ease;
  filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.45));
}

@media (prefers-reduced-motion: reduce) {
  :host { --morph: 0s; }
  .cursor { transition: none; }
}
`;

function reparentToTopLayer(host: HTMLElement): void {
  const modalDialogs = document.querySelectorAll('dialog:modal');
  const targetParent =
    modalDialogs.length > 0
      ? (modalDialogs[modalDialogs.length - 1] as HTMLElement)
      : document.documentElement;
  if (!targetParent) return;

  if (host.parentNode !== targetParent) {
    if ('moveBefore' in Element.prototype && host.isConnected) {
      try {
        (targetParent as unknown as { moveBefore: (n: Node, r: Node | null) => void }).moveBefore(
          host,
          null
        );
      } catch {
        targetParent.appendChild(host);
      }
    } else {
      targetParent.appendChild(host);
    }
  }

  try {
    if (!host.matches(':popover-open')) {
      host.showPopover();
    } else {
      // Re-promote above any newer top-layer popovers
      host.hidePopover();
      host.showPopover();
    }
  } catch {
    // Fallback if popover API is temporarily unavailable during teardown
  }
}

class AntigravityOverlayController {
  private readonly host: HTMLElement;
  private readonly root: HTMLDivElement;
  private readonly shield: HTMLDivElement;
  private readonly content: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly cursor: HTMLDivElement;
  private readonly closeBtn: HTMLButtonElement;

  private state: OverlayStatePayload = {
    mode: 'hidden',
    activity: 'Idle',
    agentName: 'Antigravity'
  };
  private confirmingDisconnect = false;
  private pointerIdleTimer: number | null = null;
  private hintTimer: number | null = null;
  private disposed = false;

  constructor() {
    this.host = document.createElement('agy-muse-overlay');
    this.host.setAttribute('popover', 'manual');
    Object.assign(this.host.style, {
      position: 'fixed',
      inset: '0',
      width: 'auto',
      height: 'auto',
      margin: '0',
      padding: '0',
      border: '0',
      background: 'transparent',
      overflow: 'visible',
      pointerEvents: 'none',
      zIndex: '2147483647'
    });

    const shadow = this.host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(OVERLAY_CSS);
    shadow.adoptedStyleSheets = [sheet];

    this.root = document.createElement('div');
    this.root.className = 'root';
    this.root.dataset.mode = 'hidden';
    this.root.dataset.shape = 'notch';
    this.root.dataset.armed = 'false';
    this.root.dataset.hint = 'false';

    this.shield = document.createElement('div');
    this.shield.className = 'shield';

    const frame = document.createElement('div');
    frame.className = 'frame';
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const bar = document.createElement('div');
      bar.className = `bar ${side}`;
      frame.appendChild(bar);
    }

    const notch = document.createElement('div');
    notch.className = 'notch';

    const avatar = document.createElement('button');
    avatar.type = 'button';
    avatar.className = 'avatar';
    avatar.textContent = 'A';
    avatar.title = 'Open Antigravity';
    avatar.addEventListener('click', (e) => {
      e.stopPropagation();
      this.emit('openPanel');
    });

    this.content = document.createElement('div');
    this.content.className = 'content';

    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'btn-close';
    this.closeBtn.textContent = '×';
    this.closeBtn.title = 'Disconnect Antigravity from this tab';
    this.closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.confirmingDisconnect = true;
      this.render();
    });

    notch.append(avatar, this.content, this.closeBtn);

    this.hint = document.createElement('div');
    this.hint.className = 'hint';
    this.hint.textContent = 'Click to take control';

    this.cursor = document.createElement('div');
    this.cursor.className = 'cursor';
    this.cursor.dataset.shown = 'false';
    this.cursor.dataset.pressed = 'false';
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', 'M3 2L3 19L8 14.5L11.2 21.2L14 19.8L10.8 13.2L17 13.2Z');
    path.setAttribute('fill', '#3b82f6');
    path.setAttribute('stroke', '#ffffff');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    this.cursor.appendChild(svg);

    this.root.append(this.shield, frame, notch, this.hint, this.cursor);
    shadow.appendChild(this.root);

    this.bindShieldEvents();
    this.bindTopLayerObservers();
  }

  private bindShieldEvents(): void {
    this.shield.addEventListener('pointermove', (e) => {
      if (this.root.dataset.armed !== 'true') return;
      this.hint.style.left = `${Math.round(e.clientX)}px`;
      this.hint.style.top = `${Math.round(e.clientY)}px`;
      this.root.dataset.hint = 'true';
      if (this.hintTimer !== null) clearTimeout(this.hintTimer);
      this.hintTimer = window.setTimeout(() => {
        this.root.dataset.hint = 'false';
      }, 1400);
    });

    this.shield.addEventListener('pointerleave', () => {
      this.root.dataset.hint = 'false';
    });

    this.shield.addEventListener('click', (e) => {
      if (!e.isTrusted || this.root.dataset.armed !== 'true') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.takeControl();
    });

    window.addEventListener(
      'keydown',
      (e) => {
        if (!e.isTrusted) return;
        if (this.root.dataset.armed === 'true' && e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.takeControl();
        }
      },
      true
    );
  }

  private bindTopLayerObservers(): void {
    const ensure = (e: Event) => {
      if (e.target === this.host) return;
      if (e.type === 'toggle' && (e as ToggleEvent).newState !== 'open') return;
      if (!this.disposed && this.state.mode !== 'hidden') {
        reparentToTopLayer(this.host);
      }
    };
    document.addEventListener('fullscreenchange', ensure, true);
    document.addEventListener('toggle', ensure, true);
  }

  private takeControl(): void {
    this.confirmingDisconnect = false;
    this.state = {
      ...this.state,
      mode: 'control',
      activity: 'Paused'
    };
    this.render();
    this.emit('takeControl');
  }

  apply(next: OverlayStatePayload): void {
    if (this.disposed) return;
    if (next.mode !== this.state.mode) {
      this.confirmingDisconnect = false;
    }
    this.state = next;

    if (next.mode === 'hidden') {
      this.root.dataset.mode = 'hidden';
      this.root.dataset.armed = 'false';
      this.root.dataset.hint = 'false';
      this.cursor.dataset.shown = 'false';
      try {
        if (this.host.matches(':popover-open')) this.host.hidePopover();
      } catch {
        // ignore
      }
      this.host.remove();
      return;
    }

    this.render();
    reparentToTopLayer(this.host);
  }

  setAgentBusy(active: boolean): void {
    if (this.disposed) return;
    this.root.dataset.agentBusy = String(active);
  }

  pointer(ev: PointerEventPayload): void {
    if (this.disposed || this.state.mode === 'hidden') return;
    this.cursor.style.transform = `translate(${Math.round(ev.x)}px, ${Math.round(ev.y)}px)`;
    this.cursor.dataset.shown = 'true';
    if (ev.kind === 'down') {
      this.cursor.dataset.pressed = 'true';
    } else if (ev.kind === 'up') {
      this.cursor.dataset.pressed = 'false';
    }
    if (this.pointerIdleTimer !== null) clearTimeout(this.pointerIdleTimer);
    this.pointerIdleTimer = window.setTimeout(() => {
      this.cursor.dataset.shown = 'false';
    }, 1800);
  }

  private render(): void {
    const { mode, activity, note, agentName = 'Antigravity' } = this.state;
    const isPill = mode === 'control' || mode === 'finished' || mode === 'taking';
    const isArmed = mode === 'working' || mode === 'waiting';

    this.root.dataset.mode = mode;
    this.root.dataset.shape = isPill ? 'pill' : 'notch';
    this.root.dataset.armed = String(isArmed && !this.confirmingDisconnect);
    if (!isArmed) {
      this.root.dataset.hint = 'false';
      this.cursor.dataset.shown = 'false';
    }

    this.content.replaceChildren();
    this.closeBtn.style.display = this.confirmingDisconnect ? 'none' : 'grid';

    if (this.confirmingDisconnect) {
      const q = document.createElement('span');
      q.className = 'name';
      q.textContent = `Disconnect ${agentName}?`;

      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'btn btn-cancel';
      cancel.textContent = 'Cancel';
      cancel.addEventListener('click', (e) => {
        e.stopPropagation();
        this.confirmingDisconnect = false;
        this.render();
      });

      const disconnect = document.createElement('button');
      disconnect.type = 'button';
      disconnect.className = 'btn btn-disconnect';
      disconnect.textContent = 'Disconnect';
      disconnect.addEventListener('click', (e) => {
        e.stopPropagation();
        this.confirmingDisconnect = false;
        this.apply({ mode: 'hidden', activity: '' });
        this.emit('disconnect');
      });

      this.content.append(q, cancel, disconnect);
      return;
    }

    if (mode === 'control') {
      const label = document.createElement('span');
      label.className = 'name';
      label.textContent = "You're in control";

      const sub = document.createElement('span');
      sub.className = 'activity';
      sub.textContent = note || `${agentName} is paused`;

      const doneBtn = document.createElement('button');
      doneBtn.type = 'button';
      doneBtn.className = 'btn btn-done';
      doneBtn.textContent = 'Done';
      doneBtn.title = `Hand control back to ${agentName}`;
      doneBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.apply({ mode: 'releasing', activity: 'Resuming...', agentName });
        this.emit('done');
      });

      this.content.append(label, sub, doneBtn);
      return;
    }

    if (mode === 'finished') {
      const label = document.createElement('span');
      label.className = 'name';
      label.textContent = `${agentName} finished`;

      const sub = document.createElement('span');
      sub.className = 'activity';
      sub.textContent = activity || 'Ready';
      this.content.append(label, sub);
      return;
    }

    const nameEl = document.createElement('span');
    nameEl.className = 'name';
    nameEl.textContent = agentName;

    const actEl = document.createElement('span');
    actEl.className = 'activity';
    actEl.textContent = note || activity || 'Working...';
    this.content.append(nameEl, actEl);
  }

  private emit(event: 'takeControl' | 'done' | 'disconnect' | 'openPanel'): void {
    try {
      void chrome.runtime.sendMessage({ type: 'overlay.event', event });
    } catch {
      // ignore if extension context invalidated
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.pointerIdleTimer !== null) clearTimeout(this.pointerIdleTimer);
    if (this.hintTimer !== null) clearTimeout(this.hintTimer);
    this.host.remove();
  }
}

(() => {
  if (window.top !== window) return;
  const g = globalThis as Record<string, unknown>;
  const existing = g[OVERLAY_KEY] as AntigravityOverlayController | undefined;
  if (existing) return;

  // Clean up orphaned overlay host elements left behind by a previous extension reload
  for (const stale of document.querySelectorAll('agy-muse-overlay')) {
    stale.remove();
  }

  const controller = new AntigravityOverlayController();
  g[OVERLAY_KEY] = controller;

  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return false;
    const msg = message as {
      type?: string;
      state?: OverlayStatePayload;
      pointer?: PointerEventPayload;
      active?: boolean;
    };
    if (msg.type === 'overlay.apply' && msg.state) {
      controller.apply(msg.state);
      return false;
    } else if (msg.type === 'overlay.agentBusy') {
      controller.setAgentBusy(Boolean(msg.active));
      requestAnimationFrame(() => {
        requestAnimationFrame(() => sendResponse({ ok: true }));
      });
      return true;
    } else if (msg.type === 'overlay.pointer' && msg.pointer) {
      controller.pointer(msg.pointer);
      return false;
    } else if (msg.type === 'overlay.dispose') {
      controller.dispose();
      delete g[OVERLAY_KEY];
      return false;
    }
    return false;
  });
})();
