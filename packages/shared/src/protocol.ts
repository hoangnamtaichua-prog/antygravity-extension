export type TakeoverMode =
  | 'hidden'
  | 'working'
  | 'waiting'
  | 'taking'
  | 'control'
  | 'releasing'
  | 'finished';

export interface ControlledTabInfo {
  tabId: number;
  windowId: number;
  title: string;
  url: string;
  active: boolean;
  groupId: number;
  mode: TakeoverMode;
  activity: string;
  note?: string | null;
  profileId?: string;
  profileName?: string;
}

export interface BrowserSummaryTab {
  tabId: number;
  windowId: number;
  title: string;
  url: string;
  active: boolean;
  groupId: number;
  controlled: boolean;
  profileId?: string;
  profileName?: string;
}

export interface ExtensionStatus {
  extensionId: string;
  profileId: string;
  profileName: string;
  version: string;
  browsingEnabled: boolean;
  groupId: number | null;
  controlledTabs: ControlledTabInfo[];
  blocklist: string[];
  updatedAt: number;
}

export interface ConnectedProfileInfo {
  profileId: string;
  profileName: string;
  connected: boolean;
  isDefault: boolean;
  browsingEnabled: boolean;
  controlledTabCount: number;
  lastSeenAt: number;
  status: ExtensionStatus | null;
}

export interface ActivityLogEntry {
  id: string;
  timestamp: number;
  level: 'info' | 'action' | 'warn' | 'error';
  message: string;
  tabId?: number;
  profileId?: string;
  command?: string;
}

export interface SidePanelTask {
  id: string;
  prompt: string;
  profileId?: string;
  profileName?: string;
  tabId?: number;
  tabUrl?: string;
  tabTitle?: string;
  createdAt: number;
  status: 'pending' | 'dispatched' | 'running' | 'completed' | 'failed';
  conversationId?: string;
  summary?: string;
  error?: string;
}

export interface BridgeStateSnapshot {
  extensionConnected: boolean;
  extensionStatus: ExtensionStatus | null;
  defaultProfileId: string | null;
  profiles: ConnectedProfileInfo[];
  antigravityConnected: boolean;
  mcpConnected: boolean;
  conversationDispatchAvailable: boolean;
  pendingTasks: SidePanelTask[];
  recentLogs: ActivityLogEntry[];
}

export type BrowserCommandName =
  | 'list_tabs'
  | 'open_tab'
  | 'activate_tab'
  | 'close_tab'
  | 'disconnect_tab'
  | 'navigate'
  | 'go_back'
  | 'go_forward'
  | 'reload'
  | 'get_ax_tree'
  | 'screenshot'
  | 'click'
  | 'hover'
  | 'type'
  | 'press_key'
  | 'scroll'
  | 'select_option'
  | 'upload_file'
  | 'evaluate'
  | 'wait_for'
  | 'request_human_takeover'
  | 'finish_task';

export interface BrowserCommandRequest {
  id: string;
  command: BrowserCommandName;
  args: Record<string, unknown>;
  profileId?: string;
  timeoutMs?: number;
}

export interface BrowserCommandResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: {
    code: string;
    message: string;
  };
}

export type WireMessage =
  | {
      type: 'hello';
      role: 'extension' | 'mcp' | 'panel';
      version: string;
      extensionId?: string;
      profileId?: string;
      profileName?: string;
    }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number }
  | { type: 'extension.status'; status: ExtensionStatus }
  | { type: 'profile.setDefault'; profileId: string | null }
  | { type: 'command.request'; request: BrowserCommandRequest }
  | { type: 'command.response'; response: BrowserCommandResponse }
  | {
      type: 'takeover.event';
      tabId: number;
      profileId?: string;
      event: 'paused' | 'resumed' | 'disconnected';
    }
  | { type: 'task.submit'; task: Omit<SidePanelTask, 'id' | 'createdAt' | 'status'> }
  | { type: 'task.update'; task: SidePanelTask }
  | { type: 'log.append'; entry: ActivityLogEntry }
  | { type: 'bridge.state'; state: BridgeStateSnapshot };
