import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { BridgeTransport } from './hub.js';

function jsonText(value: unknown): { content: Array<{ type: 'text'; text: string }> } {
  return {
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }]
  };
}

function errorText(err: unknown): {
  isError: true;
  content: Array<{ type: 'text'; text: string }>;
} {
  return {
    isError: true,
    content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }]
  };
}

const profileIdSchema = z
  .string()
  .optional()
  .describe('Optional Chrome profile ID (e.g. "agp_1a2b3c4d") or profile label to target');

export function createMuseMcpServer(transport: BridgeTransport): McpServer {
  const server = new McpServer({
    name: 'antigravity-muse',
    version: '1.0.0'
  });

  server.tool(
    'browser_status',
    'Get connection status of all connected Chrome extension profiles, controlled tabs, pending tasks, and recent logs.',
    {},
    async () => {
      try {
        const state = await transport.getState();
        return jsonText(state);
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_list_profiles',
    'List all Chrome profiles currently connected to Antigravity Muse with their profileId, profileName, and default flag.',
    {},
    async () => {
      try {
        const state = await transport.getState();
        return jsonText({
          defaultProfileId: state.defaultProfileId,
          profiles: state.profiles.map((p) => ({
            profileId: p.profileId,
            profileName: p.profileName,
            isDefault: p.isDefault,
            browsingEnabled: p.browsingEnabled,
            controlledTabCount: p.controlledTabCount
          }))
        });
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_set_default_profile',
    'Pin (or clear) the default Chrome profileId used when multiple Chrome profiles are connected and profileId is omitted.',
    {
      profileId: z
        .string()
        .nullable()
        .describe('Target profileId (or profile label), or null to clear the default pin')
    },
    async ({ profileId }) => {
      try {
        const state = await transport.setDefaultProfile(profileId);
        return jsonText({
          defaultProfileId: state.defaultProfileId,
          profiles: state.profiles.map((p) => ({
            profileId: p.profileId,
            profileName: p.profileName,
            isDefault: p.isDefault
          }))
        });
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_list_tabs',
    'List open tabs across connected Chrome profiles (or a specific profileId). Each tab includes its profileId and profileName.',
    {
      profileId: profileIdSchema
    },
    async ({ profileId }) => {
      try {
        const result = await transport.sendCommand('list_tabs', {}, 30000, profileId);
        return jsonText(result);
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_open_tab',
    'Open a new Chrome tab in the Antigravity Tab Group on the target Chrome profile and navigate to the URL.',
    {
      url: z.string().url().describe('HTTP/HTTPS URL to open'),
      active: z.boolean().optional().describe('Whether to focus the new tab (default true)'),
      profileId: profileIdSchema
    },
    async ({ url, active, profileId }) => {
      try {
        const result = await transport.sendCommand(
          'open_tab',
          { url, active: active ?? true },
          30000,
          profileId
        );
        return jsonText(result);
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_navigate',
    'Navigate an existing Chrome tab to a URL (automatically attaches debugger and shows Antigravity takeover overlay).',
    {
      tabId: z.number().int().describe('Chrome tab ID'),
      url: z.string().url().describe('Target HTTP/HTTPS URL'),
      profileId: profileIdSchema
    },
    async ({ tabId, url, profileId }) => {
      try {
        const result = await transport.sendCommand('navigate', { tabId, url }, 30000, profileId);
        return jsonText(result);
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_go_back',
    'Navigate back in history on a controlled tab.',
    { tabId: z.number().int(), profileId: profileIdSchema },
    async ({ tabId, profileId }) => {
      try {
        return jsonText(await transport.sendCommand('go_back', { tabId }, 30000, profileId));
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_go_forward',
    'Navigate forward in history on a controlled tab.',
    { tabId: z.number().int(), profileId: profileIdSchema },
    async ({ tabId, profileId }) => {
      try {
        return jsonText(await transport.sendCommand('go_forward', { tabId }, 30000, profileId));
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_reload',
    'Reload a controlled Chrome tab.',
    {
      tabId: z.number().int(),
      ignoreCache: z.boolean().optional(),
      profileId: profileIdSchema
    },
    async ({ tabId, ignoreCache, profileId }) => {
      try {
        return jsonText(
          await transport.sendCommand('reload', { tabId, ignoreCache }, 30000, profileId)
        );
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_get_ax_tree',
    'Read a compact Accessibility Tree of the page with element refs ([e1], [e2], ...) and coordinates for clicking/typing.',
    {
      tabId: z.number().int().describe('Chrome tab ID'),
      interactiveOnly: z
        .boolean()
        .optional()
        .describe('Return only interactive controls (buttons, inputs, links, etc.)'),
      maxNodes: z.number().int().min(10).max(800).optional().describe('Maximum nodes (default 250)'),
      profileId: profileIdSchema
    },
    async ({ tabId, interactiveOnly, maxNodes, profileId }) => {
      try {
        const result = (await transport.sendCommand(
          'get_ax_tree',
          {
            tabId,
            interactiveOnly: interactiveOnly ?? false,
            maxNodes: maxNodes ?? 250
          },
          30000,
          profileId
        )) as {
          url: string;
          title: string;
          viewport: { width: number; height: number; scrollX: number; scrollY: number };
          textTree: string;
          truncated: boolean;
        };
        const header = `URL: ${result.url}\nTitle: ${result.title}\nViewport: ${result.viewport.width}x${result.viewport.height} (scroll ${result.viewport.scrollX},${result.viewport.scrollY})${result.truncated ? ' [TRUNCATED]' : ''}\n\n`;
        return {
          content: [{ type: 'text', text: header + result.textTree }]
        };
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_screenshot',
    'Capture a screenshot of a Chrome tab (returns an image so you can visually inspect the UI).',
    {
      tabId: z.number().int(),
      fullPage: z.boolean().optional().describe('Capture full scrollable page (default false)'),
      format: z.enum(['png', 'jpeg']).optional().describe('Image format (default jpeg)'),
      quality: z.number().int().min(10).max(100).optional().describe('JPEG quality (default 75)'),
      profileId: profileIdSchema
    },
    async ({ tabId, fullPage, format, quality, profileId }) => {
      try {
        const result = (await transport.sendCommand(
          'screenshot',
          {
            tabId,
            fullPage: fullPage ?? false,
            format: format ?? 'jpeg',
            quality: quality ?? 75
          },
          30000,
          profileId
        )) as { data: string; mimeType: string };
        return {
          content: [
            {
              type: 'image',
              data: result.data,
              mimeType: result.mimeType
            }
          ]
        };
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_click',
    'Click an element by ref (e.g. "e12" from browser_get_ax_tree) or by viewport (x, y) coordinates. Moves the virtual cursor visibly on screen before clicking.',
    {
      tabId: z.number().int(),
      elementId: z.string().optional().describe('Element ref from browser_get_ax_tree, e.g. "e5"'),
      x: z.number().optional().describe('Viewport X coordinate if elementId is omitted'),
      y: z.number().optional().describe('Viewport Y coordinate if elementId is omitted'),
      button: z.enum(['left', 'right', 'middle']).optional(),
      clickCount: z.number().int().min(1).max(3).optional(),
      profileId: profileIdSchema
    },
    async ({ profileId, ...args }) => {
      try {
        return jsonText(await transport.sendCommand('click', args, 30000, profileId));
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_hover',
    'Move the pointer over an element ref or (x, y) coordinates.',
    {
      tabId: z.number().int(),
      elementId: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      profileId: profileIdSchema
    },
    async ({ profileId, ...args }) => {
      try {
        return jsonText(await transport.sendCommand('hover', args, 30000, profileId));
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_type',
    'Type text into an element ref (clicking/focusing it first if provided) or into the currently focused element.',
    {
      tabId: z.number().int(),
      text: z.string().describe('Text to type'),
      elementId: z.string().optional().describe('Optional element ref from browser_get_ax_tree'),
      clearFirst: z.boolean().optional().describe('Select all and clear existing value before typing'),
      submit: z.boolean().optional().describe('Press Enter after typing'),
      profileId: profileIdSchema
    },
    async ({ profileId, ...args }) => {
      try {
        return jsonText(await transport.sendCommand('type', args, 30000, profileId));
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_press_key',
    'Press a keyboard key such as Enter, Tab, Escape, Backspace, ArrowDown, etc.',
    {
      tabId: z.number().int(),
      key: z.string(),
      modifiers: z
        .array(z.enum(['Alt', 'Control', 'Meta', 'Shift']))
        .optional()
        .describe('Optional modifier keys'),
      profileId: profileIdSchema
    },
    async ({ profileId, ...args }) => {
      try {
        return jsonText(await transport.sendCommand('press_key', args, 30000, profileId));
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_scroll',
    'Scroll the page or a scrollable container.',
    {
      tabId: z.number().int(),
      direction: z.enum(['up', 'down', 'left', 'right']).optional(),
      amount: z.number().optional().describe('Pixels to scroll (default 500)'),
      x: z.number().optional(),
      y: z.number().optional(),
      profileId: profileIdSchema
    },
    async ({ profileId, ...args }) => {
      try {
        return jsonText(await transport.sendCommand('scroll', args, 30000, profileId));
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_select_option',
    'Select an option value in a <select> dropdown element by ref.',
    {
      tabId: z.number().int(),
      elementId: z.string(),
      value: z.string(),
      profileId: profileIdSchema
    },
    async ({ profileId, ...args }) => {
      try {
        return jsonText(await transport.sendCommand('select_option', args, 30000, profileId));
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_upload_file',
    'Attach one or more local files directly to an <input type="file"> element via CDP DOM.setFileInputFiles (searches both light DOM, Shadow DOM, and same-origin iframes without opening the OS file picker).',
    {
      tabId: z.number().int().describe('Chrome tab ID'),
      files: z
        .array(z.string().min(1))
        .min(1)
        .describe('One or more local file paths to attach (resolved to absolute paths)'),
      selector: z
        .string()
        .optional()
        .describe('CSS selector for the target <input type="file"> (default: input[type="file"])'),
      elementId: z
        .string()
        .optional()
        .describe('Optional element ref from browser_get_ax_tree targeting an <input type="file">'),
      index: z
        .number()
        .int()
        .optional()
        .describe('0-based index when multiple file inputs match selector (supports negative index like -1; default 0)'),
      profileId: profileIdSchema
    },
    async ({ tabId, files, selector, elementId, index, profileId }) => {
      try {
        const resolvedFiles = files.map((filePath) => {
          const abs = path.resolve(filePath);
          if (!fs.existsSync(abs)) {
            throw new Error(`File not found: ${abs}`);
          }
          if (!fs.statSync(abs).isFile()) {
            throw new Error(`Path is not a file: ${abs}`);
          }
          return abs;
        });
        return jsonText(
          await transport.sendCommand(
            'upload_file',
            { tabId, files: resolvedFiles, selector, elementId, index },
            60000,
            profileId
          )
        );
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_wait_for',
    'Wait until specific text or a CSS selector appears in the tab.',
    {
      tabId: z.number().int(),
      text: z.string().optional(),
      selector: z.string().optional(),
      timeoutMs: z.number().int().min(100).max(60000).optional(),
      profileId: profileIdSchema
    },
    async ({ profileId, ...args }) => {
      try {
        const timeoutMs = (args.timeoutMs ?? 10000) + 5000;
        return jsonText(await transport.sendCommand('wait_for', args, timeoutMs, profileId));
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_evaluate',
    'Evaluate a JavaScript expression in the page context and return its JSON-serializable result.',
    {
      tabId: z.number().int(),
      expression: z.string(),
      profileId: profileIdSchema
    },
    async ({ profileId, ...args }) => {
      try {
        return jsonText(await transport.sendCommand('evaluate', args, 30000, profileId));
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_request_human_takeover',
    'Pause automation on a tab and hand control to the human user (e.g. for sign-in, 2FA, CAPTCHA, or payment). Blocks until the user clicks Done on the Chrome overlay.',
    {
      tabId: z.number().int(),
      reason: z.string().describe('Short message shown to the user explaining why help is needed'),
      timeoutMs: z.number().int().min(5000).max(600000).optional(),
      profileId: profileIdSchema
    },
    async ({ tabId, reason, timeoutMs, profileId }) => {
      try {
        const waitMs = timeoutMs ?? 300000;
        const result = await transport.sendCommand(
          'request_human_takeover',
          { tabId, reason, timeoutMs: waitMs },
          waitMs + 5000,
          profileId
        );
        return jsonText(result);
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_finish_task',
    'Show the finished state on Chrome overlay for a tab (or all controlled tabs) with a concise summary.',
    {
      tabId: z.number().int().optional(),
      summary: z.string().describe('Short completion text shown in the Chrome overlay pill'),
      profileId: profileIdSchema
    },
    async ({ profileId, ...args }) => {
      try {
        return jsonText(await transport.sendCommand('finish_task', args, 30000, profileId));
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_disconnect_tab',
    'Detach Antigravity debugger & overlay from a tab while keeping the tab open for the user.',
    { tabId: z.number().int(), profileId: profileIdSchema },
    async ({ tabId, profileId }) => {
      try {
        return jsonText(await transport.sendCommand('disconnect_tab', { tabId }, 30000, profileId));
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_close_tab',
    'Close a controlled Chrome tab.',
    { tabId: z.number().int(), profileId: profileIdSchema },
    async ({ tabId, profileId }) => {
      try {
        return jsonText(await transport.sendCommand('close_tab', { tabId }, 30000, profileId));
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_get_pending_tasks',
    'Fetch tasks submitted by the user in the Chrome Side Panel (including profileId/profileName).',
    {},
    async () => {
      try {
        const state = await transport.getState();
        return jsonText({ tasks: state.pendingTasks });
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    'browser_update_task',
    'Update status/summary of a Chrome Side Panel task.',
    {
      taskId: z.string(),
      status: z.enum(['pending', 'dispatched', 'running', 'completed', 'failed']),
      summary: z.string().optional(),
      error: z.string().optional()
    },
    async ({ taskId, status, summary, error }) => {
      try {
        const updated = await transport.updateTask(taskId, { status, summary, error });
        if (!updated) {
          return errorText(new Error(`Task ${taskId} not found`));
        }
        return jsonText({ task: updated });
      } catch (err) {
        return errorText(err);
      }
    }
  );

  return server;
}
