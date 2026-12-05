import type { SidePanelTask } from '@antigravity-muse/shared';

export interface AntigravityEnv {
  lsAddress: string;
  csrfToken: string;
  projectId?: string;
}

export function readAntigravityEnv(): AntigravityEnv | null {
  const lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS?.trim();
  const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
  if (!lsAddress || !csrfToken) return null;
  const projectId = process.env.ANTIGRAVITY_PROJECT_ID?.trim();
  return { lsAddress, csrfToken, projectId };
}

export function formatBrowserTaskPrompt(
  task: Pick<SidePanelTask, 'prompt' | 'profileId' | 'profileName' | 'tabId' | 'tabUrl' | 'tabTitle'>
): string {
  const contextLines: string[] = [
    '[Antigravity Muse — Chrome Browser Task]',
    `User request: ${task.prompt}`
  ];
  if (task.profileId) {
    contextLines.push(
      `Target Chrome profile: profileId=${task.profileId}, profileName=${JSON.stringify(task.profileName ?? '')}`
    );
  }
  if (task.tabId !== undefined || task.tabUrl) {
    contextLines.push(
      `Attached Chrome tab: tabId=${task.tabId ?? 'unknown'}, title=${JSON.stringify(task.tabTitle ?? '')}, url=${task.tabUrl ?? 'unknown'}`
    );
  }
  contextLines.push(
    'Use the antigravity-muse MCP browser_* tools (passing profileId when targeting this Chrome profile) to inspect and act on the user\'s Chrome browser. Keep the user informed and call browser_request_human_takeover if login, 2FA, CAPTCHA, or payment is required.'
  );
  return contextLines.join('\n');
}

export async function dispatchTaskToAntigravity(
  task: Pick<SidePanelTask, 'prompt' | 'profileId' | 'profileName' | 'tabId' | 'tabUrl' | 'tabTitle'>,
  envOverride?: AntigravityEnv | null
): Promise<{ dispatched: boolean; conversationId?: string; error?: string }> {
  const env = envOverride ?? readAntigravityEnv();
  if (!env) {
    return {
      dispatched: false,
      error: 'ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN not present in bridge environment; task queued for active agent pickup.'
    };
  }

  const title = task.prompt.trim().slice(0, 64) || 'Chrome Browser Task';
  const body: Record<string, unknown> = {
    title,
    tags: ['antigravity-muse'],
    prompt: [{ text: formatBrowserTaskPrompt(task) }]
  };
  if (env.projectId && env.projectId !== 'outside-of-project') {
    body.projectId = env.projectId;
  }

  try {
    const res = await fetch(
      `http://${env.lsAddress}/product.v1.ConversationService/CreateConversation`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': env.csrfToken
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000)
      }
    );

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        dispatched: false,
        error: `ConversationService returned HTTP ${res.status}: ${text.slice(0, 200)}`
      };
    }

    const json = (await res.json()) as { conversation?: { id?: string } };
    return {
      dispatched: true,
      conversationId: json.conversation?.id
    };
  } catch (err) {
    return {
      dispatched: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
