import {
  DEFAULT_BLOCKLIST_PATTERNS,
  normalizeBlocklist,
  type BridgeStateSnapshot,
  type ConnectedProfileInfo,
  type ControlledTabInfo,
  type SidePanelTask,
  type WireMessage
} from '@antigravity-muse/shared';

interface AttachedTab {
  tabId?: number;
  title: string;
  url: string;
}

const connBadge = document.getElementById('conn-badge')!;
const pairBtn = document.getElementById('pair-btn') as HTMLButtonElement;
const profileIdText = document.getElementById('profile-id-text')!;
const copyIdBtn = document.getElementById('copy-id-btn') as HTMLButtonElement;
const profileNameInput = document.getElementById('profile-name-input') as HTMLInputElement;
const saveProfileBtn = document.getElementById('save-profile-btn') as HTMLButtonElement;
const pinDefaultBtn = document.getElementById('pin-default-btn') as HTMLButtonElement;
const profileHint = document.getElementById('profile-hint')!;
const profilesList = document.getElementById('profiles-list')!;
const browseToggle = document.getElementById('browse-toggle') as HTMLInputElement;
const attachTabBtn = document.getElementById('attach-tab-btn') as HTMLButtonElement;
const attachedPill = document.getElementById('attached-pill')!;
const attachedTitle = document.getElementById('attached-title')!;
const detachTabBtn = document.getElementById('detach-tab-btn') as HTMLButtonElement;
const promptInput = document.getElementById('prompt-input') as HTMLTextAreaElement;
const sendBtn = document.getElementById('send-btn') as HTMLButtonElement;
const dispatchHint = document.getElementById('dispatch-hint')!;
const tabsList = document.getElementById('tabs-list')!;
const tabCount = document.getElementById('tab-count')!;
const tasksList = document.getElementById('tasks-list')!;
const taskCount = document.getElementById('task-count')!;
const logsList = document.getElementById('logs-list')!;
const portInput = document.getElementById('port-input') as HTMLInputElement;
const tokenInput = document.getElementById('token-input') as HTMLInputElement;
const blocklistInput = document.getElementById('blocklist-input') as HTMLTextAreaElement;
const autoPairBtn = document.getElementById('auto-pair-btn') as HTMLButtonElement;
const saveSettingsBtn = document.getElementById('save-settings-btn') as HTMLButtonElement;
const settingsMsg = document.getElementById('settings-msg')!;

let attachedTab: AttachedTab | null = null;
let panelWs: WebSocket | null = null;
let bridgePort = 41923;
let authToken = '';
let currentProfileId = '';
let currentProfileName = 'Chrome Profile';
let isDefaultProfile = false;
let panelRetryTimer: number | null = null;

function setAttachedTab(tab: AttachedTab | null): void {
  attachedTab = tab;
  if (!tab) {
    attachedPill.hidden = true;
    attachedTitle.textContent = '';
    return;
  }
  attachedPill.hidden = false;
  attachedTitle.textContent = tab.title || tab.url || `Tab ${tab.tabId ?? ''}`;
}

async function loadSettingsIntoUi(): Promise<void> {
  const res = (await chrome.runtime
    .sendMessage({ type: 'panel.command', action: 'getStatus' })
    .catch(() => null)) as
    | { ok?: boolean; status?: { profileId?: string; profileName?: string } }
    | null;

  const stored = await chrome.storage.local.get([
    'bridgePort',
    'authToken',
    'browsingEnabled',
    'blocklist',
    'profileId',
    'profileName'
  ]);
  bridgePort = typeof stored.bridgePort === 'number' ? stored.bridgePort : 41923;
  authToken = typeof stored.authToken === 'string' ? stored.authToken : '';
  currentProfileId =
    res?.status?.profileId ||
    (typeof stored.profileId === 'string' ? stored.profileId : '') ||
    '';
  currentProfileName =
    res?.status?.profileName ||
    (typeof stored.profileName === 'string' ? stored.profileName : '') ||
    'Chrome Profile';

  profileIdText.textContent = currentProfileId || 'generating…';
  if (document.activeElement !== profileNameInput) {
    profileNameInput.value = currentProfileName;
  }

  browseToggle.checked = stored.browsingEnabled !== false;
  portInput.value = String(bridgePort);
  tokenInput.value = authToken;

  const list = Array.isArray(stored.blocklist)
    ? stored.blocklist.map(String)
    : DEFAULT_BLOCKLIST_PATTERNS;
  blocklistInput.value = list.join('\n');
}

function schedulePanelRetry(): void {
  if (panelRetryTimer !== null) return;
  panelRetryTimer = window.setTimeout(() => {
    panelRetryTimer = null;
    if (!panelWs || panelWs.readyState !== WebSocket.OPEN) {
      void autoPairLocal();
    }
  }, 3000);
}

async function autoPairLocal(): Promise<boolean> {
  const port = Number(portInput.value) || bridgePort || 41923;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/pair`, {
      method: 'POST',
      headers: {
        'X-Antigravity-Muse-Client': 'chrome-extension'
      },
      signal: AbortSignal.timeout(2500)
    });
    if (!res.ok) {
      connBadge.dataset.state = 'offline';
      connBadge.textContent = `Pairing rejected (HTTP ${res.status})`;
      schedulePanelRetry();
      return false;
    }
    const data = (await res.json()) as { port: number; authToken: string };
    if (!data.authToken) {
      connBadge.dataset.state = 'offline';
      connBadge.textContent = 'Bridge offline — waiting…';
      schedulePanelRetry();
      return false;
    }
    bridgePort = data.port || port;
    authToken = data.authToken;
    portInput.value = String(bridgePort);
    tokenInput.value = authToken;
    await chrome.storage.local.set({ bridgePort, authToken });
    await chrome.runtime.sendMessage({ type: 'panel.command', action: 'reconnect' });
    connectPanelWs();
    return true;
  } catch {
    connBadge.dataset.state = 'offline';
    connBadge.textContent = 'Bridge offline — waiting for Antigravity…';
    schedulePanelRetry();
    return false;
  }
}

function connectPanelWs(): void {
  if (panelWs) {
    try {
      panelWs.close();
    } catch {
      // ignore
    }
    panelWs = null;
  }
  if (!authToken) {
    connBadge.dataset.state = 'offline';
    connBadge.textContent = 'Not paired · Start Antigravity MCP';
    schedulePanelRetry();
    return;
  }

  let opened = false;
  const ws = new WebSocket(
    `ws://127.0.0.1:${bridgePort}/ws?role=panel&token=${encodeURIComponent(authToken)}`
  );
  panelWs = ws;

  ws.addEventListener('open', () => {
    opened = true;
  });

  ws.addEventListener('message', (event) => {
    let msg: WireMessage;
    try {
      msg = JSON.parse(String(event.data)) as WireMessage;
    } catch {
      return;
    }
    if (msg.type === 'bridge.state') {
      renderBridgeState(msg.state);
    }
  });

  ws.addEventListener('close', () => {
    if (panelWs === ws) {
      panelWs = null;
      connBadge.dataset.state = 'offline';
      connBadge.textContent = opened ? 'Bridge disconnected — retrying…' : 'Pairing failed — retrying…';
      schedulePanelRetry();
    }
  });
}

function renderBridgeState(state: BridgeStateSnapshot): void {
  const selfProfile = state.profiles.find((p) => p.profileId === currentProfileId);
  isDefaultProfile = state.defaultProfileId === currentProfileId;
  pinDefaultBtn.dataset.active = String(isDefaultProfile);
  pinDefaultBtn.textContent = isDefaultProfile ? '★ Default' : 'Pin Default';

  if (selfProfile && (state.mcpConnected || state.antigravityConnected)) {
    connBadge.dataset.state = 'online';
    connBadge.textContent = `Connected (${state.profiles.length} profile${state.profiles.length > 1 ? 's' : ''})`;
  } else if (state.extensionConnected && (state.mcpConnected || state.antigravityConnected)) {
    connBadge.dataset.state = 'paired';
    connBadge.textContent = 'Bridge online · This profile connecting…';
  } else if (state.extensionConnected) {
    connBadge.dataset.state = 'paired';
    connBadge.textContent = 'Bridge connected (MCP idle)';
  } else {
    connBadge.dataset.state = 'offline';
    connBadge.textContent = 'Extension connecting…';
  }

  renderConnectedProfiles(state.profiles);
  renderControlledTabs(selfProfile?.status?.controlledTabs ?? []);
  renderTasks(state.pendingTasks);
  renderLogs(state.recentLogs);
}

function renderConnectedProfiles(profiles: ConnectedProfileInfo[]): void {
  profilesList.replaceChildren();
  for (const prof of profiles) {
    const pill = document.createElement('span');
    pill.className = 'profile-pill';
    pill.dataset.self = String(prof.profileId === currentProfileId);
    const flags = [
      prof.profileId === currentProfileId ? 'this' : null,
      prof.isDefault ? '★ default' : null
    ]
      .filter(Boolean)
      .join(', ');
    pill.textContent = `${prof.profileName} (${prof.profileId})${flags ? ` [${flags}]` : ''}`;
    pill.title = 'Click to copy profile ID';
    pill.style.cursor = 'pointer';
    pill.addEventListener('click', () => {
      void copyProfileId(prof.profileId);
    });
    profilesList.appendChild(pill);
  }
}

function renderControlledTabs(tabs: ControlledTabInfo[]): void {
  tabCount.textContent = String(tabs.length);
  if (tabs.length === 0) {
    tabsList.innerHTML = '<div class="empty">No tabs currently controlled in this profile.</div>';
    return;
  }
  tabsList.replaceChildren();
  for (const tab of tabs) {
    const card = document.createElement('div');
    card.className = 'item-card';

    const top = document.createElement('div');
    top.className = 'item-top';

    const title = document.createElement('div');
    title.className = 'item-title';
    title.textContent = tab.title || tab.url || `Tab ${tab.tabId}`;

    const mode = document.createElement('span');
    mode.className = 'mode-pill';
    mode.dataset.mode = tab.mode;
    mode.textContent = tab.mode === 'control' ? 'In control' : tab.mode;

    top.append(title, mode);

    const sub = document.createElement('div');
    sub.className = 'item-sub';
    sub.textContent = tab.note || tab.activity || tab.url;

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    const focusBtn = document.createElement('button');
    focusBtn.type = 'button';
    focusBtn.className = 'btn-mini';
    focusBtn.textContent = 'Focus';
    focusBtn.addEventListener('click', () => {
      void chrome.tabs.update(tab.tabId, { active: true });
      void chrome.windows.update(tab.windowId, { focused: true });
    });

    actions.appendChild(focusBtn);

    if (tab.mode === 'control') {
      const resumeBtn = document.createElement('button');
      resumeBtn.type = 'button';
      resumeBtn.className = 'btn-mini';
      resumeBtn.textContent = 'Hand Back';
      resumeBtn.addEventListener('click', () => {
        void chrome.runtime.sendMessage({
          type: 'panel.command',
          action: 'resumeTab',
          tabId: tab.tabId
        });
      });
      actions.appendChild(resumeBtn);
    }

    const discBtn = document.createElement('button');
    discBtn.type = 'button';
    discBtn.className = 'btn-mini danger';
    discBtn.textContent = 'Disconnect';
    discBtn.addEventListener('click', () => {
      void chrome.runtime.sendMessage({
        type: 'panel.command',
        action: 'disconnectTab',
        tabId: tab.tabId
      });
    });

    actions.appendChild(discBtn);
    card.append(top, sub, actions);
    tabsList.appendChild(card);
  }
}

function renderTasks(tasks: SidePanelTask[]): void {
  taskCount.textContent = String(tasks.length);
  if (tasks.length === 0) {
    tasksList.innerHTML = '<div class="empty">No browser tasks queued yet.</div>';
    return;
  }
  tasksList.replaceChildren();
  for (const task of tasks.slice(0, 6)) {
    const card = document.createElement('div');
    card.className = 'item-card';

    const top = document.createElement('div');
    top.className = 'item-top';

    const title = document.createElement('div');
    title.className = 'item-title';
    title.textContent = task.prompt;

    const pill = document.createElement('span');
    pill.className = 'mode-pill';
    pill.textContent = task.status;

    top.append(title, pill);

    const sub = document.createElement('div');
    sub.className = 'item-sub';
    const profTag = task.profileId ? `[${task.profileName || task.profileId}] ` : '';
    sub.textContent = profTag + (task.summary || task.error || task.tabUrl || 'Queued in bridge');

    card.append(top, sub);
    tasksList.appendChild(card);
  }
}

function renderLogs(logs: BridgeStateSnapshot['recentLogs']): void {
  logsList.replaceChildren();
  for (const entry of logs.slice(0, 20)) {
    const row = document.createElement('div');
    row.className = 'log-line';
    const time = new Date(entry.timestamp).toLocaleTimeString();
    row.textContent = `[${time}] ${entry.message}`;
    logsList.appendChild(row);
  }
}

async function copyProfileId(idToCopy = currentProfileId): Promise<void> {
  if (!idToCopy) return;
  try {
    await navigator.clipboard.writeText(idToCopy);
    const oldText = copyIdBtn.textContent;
    copyIdBtn.textContent = 'Copied!';
    profileHint.textContent = `Copied "${idToCopy}" — paste it into Antigravity (e.g. "dùng profile ${idToCopy}").`;
    setTimeout(() => {
      copyIdBtn.textContent = oldText || 'Copy ID';
    }, 1500);
  } catch {
    profileHint.textContent = `Profile ID: ${idToCopy}`;
  }
}

async function saveProfileName(): Promise<void> {
  const nextName = profileNameInput.value.trim() || 'Chrome Profile';
  currentProfileName = nextName;
  await chrome.runtime.sendMessage({
    type: 'panel.command',
    action: 'updateProfileName',
    profileName: nextName
  });
  profileHint.textContent = `Saved label "${nextName}" for ${currentProfileId}.`;
}

async function attachCurrentTab(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  setAttachedTab({
    tabId: tab.id,
    title: tab.title || '',
    url: tab.url || ''
  });
}

async function submitPrompt(): Promise<void> {
  const prompt = promptInput.value.trim();
  if (!prompt) return;

  if (!authToken) {
    const paired = await autoPairLocal();
    if (!paired) {
      dispatchHint.textContent = 'Bridge not paired. Ensure Antigravity MCP is running.';
      return;
    }
  }

  sendBtn.disabled = true;
  dispatchHint.textContent = 'Sending to Antigravity…';
  try {
    const res = await fetch(`http://127.0.0.1:${bridgePort}/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        prompt,
        profileId: currentProfileId,
        profileName: currentProfileName,
        tabId: attachedTab?.tabId,
        tabUrl: attachedTab?.url,
        tabTitle: attachedTab?.title
      })
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const { task } = (await res.json()) as { task: SidePanelTask };
    promptInput.value = '';
    dispatchHint.textContent =
      task.status === 'dispatched'
        ? 'Dispatched to Antigravity!'
        : `Queued for profile ${currentProfileId} — ask Antigravity to check pending browser tasks.`;
  } catch (err) {
    dispatchHint.textContent = err instanceof Error ? err.message : 'Failed to send task';
  } finally {
    sendBtn.disabled = false;
  }
}

async function checkPendingAttachIntent(): Promise<void> {
  const res = await chrome.storage.session.get('agy.panelAttachTab');
  const intent = res['agy.panelAttachTab'] as
    | { tabId?: number; title?: string; url?: string; selectionText?: string; ts?: number }
    | undefined;
  if (intent && intent.ts && Date.now() - intent.ts < 15000) {
    setAttachedTab({
      tabId: intent.tabId,
      title: intent.title || '',
      url: intent.url || ''
    });
    if (intent.selectionText && !promptInput.value) {
      promptInput.value = `About this selection:\n"${intent.selectionText}"\n\n`;
    }
    await chrome.storage.session.remove('agy.panelAttachTab');
  }
}

copyIdBtn.addEventListener('click', () => void copyProfileId());
saveProfileBtn.addEventListener('click', () => void saveProfileName());
profileNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    void saveProfileName();
  }
});
pinDefaultBtn.addEventListener('click', () => {
  void chrome.runtime.sendMessage({
    type: 'panel.command',
    action: 'setDefaultProfile',
    clear: isDefaultProfile
  });
});

browseToggle.addEventListener('change', () => {
  void chrome.runtime.sendMessage({
    type: 'panel.command',
    action: 'setBrowsingEnabled',
    enabled: browseToggle.checked
  });
});

attachTabBtn.addEventListener('click', () => void attachCurrentTab());
detachTabBtn.addEventListener('click', () => setAttachedTab(null));
sendBtn.addEventListener('click', () => void submitPrompt());

promptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    void submitPrompt();
  }
});

for (const chip of document.querySelectorAll<HTMLButtonElement>('.chip[data-prompt]')) {
  chip.addEventListener('click', () => {
    promptInput.value = chip.dataset.prompt || '';
    promptInput.focus();
  });
}

pairBtn.addEventListener('click', () => {
  void (async () => {
    const ok = await autoPairLocal();
    if (!ok) {
      await chrome.runtime.sendMessage({ type: 'panel.command', action: 'reconnect' });
      connectPanelWs();
    }
  })();
});

autoPairBtn.addEventListener('click', () => {
  void (async () => {
    const ok = await autoPairLocal();
    settingsMsg.textContent = ok
      ? 'Auto-paired with local bridge!'
      : 'Could not reach bridge on localhost.';
  })();
});

saveSettingsBtn.addEventListener('click', () => {
  void (async () => {
    const port = Number(portInput.value) || 41923;
    const token = tokenInput.value.trim();
    const blocklist = normalizeBlocklist(blocklistInput.value.split(/\r?\n/));
    await chrome.storage.local.set({ bridgePort: port, authToken: token, blocklist });
    bridgePort = port;
    authToken = token;
    await chrome.runtime.sendMessage({ type: 'panel.command', action: 'reconnect' });
    connectPanelWs();
    settingsMsg.textContent = 'Settings saved.';
  })();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes['agy.panelAttachTab']?.newValue) {
    void checkPendingAttachIntent();
  }
});

async function init(): Promise<void> {
  await loadSettingsIntoUi();
  if (!authToken) {
    await autoPairLocal();
  } else {
    connectPanelWs();
  }
  await checkPendingAttachIntent();
}

void init();
