<div align="center">

# Antigravity Chrome Extension & MCP Bridge

**Operate your live, logged-in Google Chrome browser directly from Antigravity — with Multi-Profile IDs, dedicated Tab Groups, compact CDP Accessibility Trees, and a Human Takeover Overlay.**

**English** | [Tiếng Việt](./README.vi.md)

[![Chrome MV3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20(stdio)-06b6d4)](https://modelcontextprotocol.io/)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Release](https://img.shields.io/github/v/release/hoangnamtaichua-prog/antygravity-extension?color=6366f1)](https://github.com/hoangnamtaichua-prog/antygravity-extension/releases/latest)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-orange.svg)](./LICENSE)

</div>

---

## Overview

Unlike headless or isolated browser sandboxes where you have to log into every site again, **Antigravity Chrome Extension** connects Antigravity directly to your real Google Chrome profiles over a local-only bridge (`127.0.0.1:41923`).

### Key Highlights

- **Real Chrome Profiles & Sessions** — Works directly inside your everyday Chrome browser with existing sign-ins, cookies, and extensions.
- **Multi-Profile ID Routing (`agp_xxxxxxxx`)** — Run multiple Chrome profiles simultaneously without collisions. Copy a profile's ID from its Side Panel and paste it into Antigravity so commands always target the exact profile you intend.
- **Human Takeover Overlay** — Controlled tabs display a glowing viewport border, a status notch, a smooth virtual pointer, and a protective shield. Click anywhere (or press `Esc`) to pause automation and take over immediately for logins, 2FA, CAPTCHAs, or payments, then click **Done** to hand control back.
- **Dedicated `Antigravity` Tab Group** — Every tab controlled by Antigravity is grouped into a blue `Antigravity` tab group. Dragging a tab out of the group immediately detaches debugger control.
- **Token-Efficient CDP 1.3 Engine** — Compacts `Accessibility.getFullAXTree` + DOM bounding boxes into concise `[e1]..[eN]` references with screen coordinates, plus native screenshot capture and Shadow DOM/iframe file upload (`DOM.setFileInputFiles`).
- **100% Local & Hardened Security** — No cloud relay. Runs strictly on `127.0.0.1` with Bearer token auth, strict `Origin`/custom-header pairing rules, restricted scheme blocking (`chrome://`, `file://`, `javascript:`), and a configurable URL blocklist.

---

## Architecture

```mermaid
flowchart LR
  subgraph Chrome["Google Chrome (1 or more profiles)"]
    P1["Profile A (agp_8a3f9c12)<br/>Side Panel + CDP 1.3 + Overlay"]
    P2["Profile B (agp_3b9e21c0)<br/>Side Panel + CDP 1.3 + Overlay"]
  end

  subgraph Local["Local Machine (127.0.0.1:41923)"]
    HUB["Local HTTP / WebSocket Hub<br/>Bearer Auth + Origin Check + Profile Router"]
    MCP["Antigravity MCP Server<br/>(stdio · 26 browser_* tools)"]
  end

  AGY["Antigravity Agent / IDE / App"]

  P1 <-->|"WebSocket + JSON"| HUB
  P2 <-->|"WebSocket + JSON"| HUB
  HUB <-->|"In-process or WS multiplex"| MCP
  MCP <-->|"MCP stdio"| AGY
```

---

## Prerequisites

- **Node.js 20+** (`node -v`)
- **Google Chrome 137+** (Manifest V3 + `sidePanel` + `popover="manual"`)
- **Antigravity** (App, IDE, or CLI)

---

## Step-by-Step Installation

### Step 1 — Clone, Install, Build & Test

```bash
git clone https://github.com/hoangnamtaichua-prog/antygravity-extension.git
cd antygravity-extension
npm install
npm run build
npm test
```

> All workspace packages (`shared`, `mcp-bridge`, `chrome-extension`) will compile into their respective `dist/` folders, generate PNG icons, and run the automated hub/protocol test suite.

### Step 2 — Install the Antigravity Plugin

Run the helper script so Antigravity automatically discovers the plugin, skill, rules, and MCP server:

```bash
npm run install-plugin
```

What this script does:
1. Copies `plugin/` into `~/.gemini/config/plugins/antigravity-muse/`.
2. Writes `~/.gemini/config/plugins/antigravity-muse/mcp_config.json` pointing directly to your local `packages/mcp-bridge/dist/index.js`.
3. Keeps your repository clean (no personal machine paths committed to Git).

> **Tip:** After running `npm run install-plugin`, open **Customizations → Plugins → Antigravity Muse** in Antigravity (or start a new conversation) so Antigravity loads the MCP server and starts the local bridge on `127.0.0.1:41923`.

### Step 3 — Load the Chrome Extension

You can either load the folder you just built, **or download the pre-built `antigravity-extension.zip`** directly from **[GitHub Releases](https://github.com/hoangnamtaichua-prog/antygravity-extension/releases/latest)** and extract it.

1. Open Google Chrome and navigate to `chrome://extensions`.
2. Turn **ON** **Developer mode** (top-right toggle).
3. Click **Load unpacked** (top-left).
4. Select either the extracted release folder or the built folder:
   ```text
   <path-to-repo>/packages/chrome-extension/dist
   ```

<p align="center">
  <img src="./docs/images/01-chrome-extensions.png" alt="Loading Antigravity unpacked extension in chrome://extensions with Developer mode enabled" width="880" />
</p>

> **Optional — Create a clean shareable `.zip`:**
> Run `npm run package:extension` to produce a minified bundle without source maps at `release/antigravity-extension.zip`.

---

## Using the Side Panel & Multi-Profile IDs

### Opening the Side Panel

You can open the **Antigravity** Side Panel in three ways:
- Click the **Antigravity** icon in the Chrome toolbar (pin it for quick access).
- Press **`Alt+Shift+C`** on any page (automatically attaches the active tab).
- Right-click anywhere on a webpage (or selected text) → **Ask Antigravity about this page**.

On first open, the Side Panel automatically pairs with the local bridge at `127.0.0.1:41923` and switches to **Connected** (green).

<p align="center">
  <img src="./docs/images/02-sidepanel-dark.png" alt="Antigravity Chrome Side Panel in Dark Mode showing Multi-Profile ID, Controlled Tabs, and Tasks" width="400" />
  &nbsp;&nbsp;
  <img src="./docs/images/03-sidepanel-settings-light.png" alt="Antigravity Side Panel in Light Mode showing Bridge & Safety Settings" width="400" />
</p>

### Multi-Profile Workflow (Never Open in the Wrong Chrome Profile)

If you use multiple Chrome profiles on the same machine (for example **Work**, **Personal**, or separate client/social media profiles):

1. Open `chrome://extensions` in **each Chrome profile** and load `packages/chrome-extension/dist`.
2. Each profile automatically generates a unique, persistent **Profile ID** (e.g. `agp_8a3f9c12`) stored locally in that profile's `chrome.storage.local`.
3. In the **This Chrome Profile** card:
   - Give the profile a memorable **Label** (e.g. `Work`, `Personal`, `FB Page`) and click **Save**.
   - Click **Copy ID** to copy `agp_8a3f9c12` to your clipboard.
   - Optionally click **Pin Default** (`★ Default`) on your primary profile.
4. Paste the Profile ID into your Antigravity prompt:
   > *"Use Chrome profile `agp_8a3f9c12` to open GitHub and check open issues."*
   > *"Check the Facebook tab in profile `Work`."*

**Safety behavior when multiple profiles are connected:**
- `browser_list_tabs` lists tabs across all connected profiles, tagging every tab with `profileId` and `profileName`.
- Commands with a `tabId` automatically route to the Chrome profile owning that tab.
- `browser_open_tab` without a `profileId` (when ≥ 2 profiles are connected and no default is pinned) **refuses with an explicit list of connected Profile IDs** instead of silently opening in the wrong profile.

---

## Live Control & Human Takeover Overlay

### Working Mode

Whenever Antigravity opens or inspects a tab, the tab is placed in a blue **`Antigravity` Tab Group** and renders an encapsulated Closed Shadow DOM overlay (`popover="manual"`):
- **Glowing viewport frame** indicating active automation.
- **Top status notch** showing the current action (e.g. *Clicking element*, *Reading page structure*) and an **`×`** disconnect button.
- **Virtual cursor** visibly gliding to targets before clicks.
- **Protective shield** preventing accidental clicks while Antigravity is working.

<p align="center">
  <img src="./docs/images/04-overlay-working.png" alt="Antigravity Working Overlay with glowing border, top status notch, and virtual cursor" width="900" />
</p>

### Human-in-the-Loop Takeover Mode

You stay in full control at every moment:
- **Manual takeover:** Click anywhere on a controlled page (or press **`Esc`**) to pause Antigravity immediately.
- **Agent-requested takeover:** When Antigravity encounters login, 2FA, CAPTCHA, or payment, it calls `browser_request_human_takeover(tabId, reason)`, activates the tab, and waits for you.
- The top notch morphs into a floating pill: **`You're in control · [reason] · [Done] [×]`**.
- Complete your action manually, then click **`Done`** to hand control back — or click **`×`** (or drag the tab out of the `Antigravity` Tab Group) to disconnect completely.

<p align="center">
  <img src="./docs/images/05-overlay-takeover.png" alt="Antigravity Human Takeover Overlay showing You're in control pill and Done button" width="900" />
</p>

---

## MCP Tools Reference (26 Tools)

Every tab-oriented tool accepts an optional `profileId` (either `agp_xxxxxxxx` or a unique profile label).

| Category | Tool | Description |
| :--- | :--- | :--- |
| **Status & Profiles** | `browser_status` | Connection state, all profiles, controlled tabs, queued tasks, and recent logs |
| | `browser_list_profiles` | List connected Chrome profiles with `profileId`, `profileName`, and `isDefault` |
| | `browser_set_default_profile` | Pin (or clear) the default `profileId` on the bridge |
| **Tab Management** | `browser_list_tabs` | List open tabs across all profiles (or a specific `profileId`) |
| | `browser_open_tab` | Open a new tab in the `Antigravity` Tab Group |
| | `browser_disconnect_tab` | Detach debugger and hide overlay while keeping the tab open |
| | `browser_close_tab` | Disconnect and close a controlled tab |
| **Navigation** | `browser_navigate` | Navigate a tab to an `http(s)://` URL (prescreened against blocklist) |
| | `browser_go_back` / `browser_go_forward` | Navigate browser history |
| | `browser_reload` | Reload tab (with optional `ignoreCache`) |
| **Inspection** | `browser_get_ax_tree` | Compact Accessibility Tree with `[e1]..[eN]` element refs & `@(x,y)` centers |
| | `browser_screenshot` | Capture viewport or full-page screenshot (JPEG/PNG returned as MCP image) |
| | `browser_evaluate` | Evaluate JS expression in the page and return JSON-serializable value |
| | `browser_wait_for` | Wait until specific text or CSS selector appears |
| **Interaction** | `browser_click` | Move virtual cursor & click by `elementId` ref or `(x, y)` coordinates |
| | `browser_hover` | Move pointer over `elementId` or `(x, y)` |
| | `browser_type` | Focus/click optional `elementId`, clear if requested, insert text, optional Enter |
| | `browser_press_key` | Press keyboard key (`Enter`, `Tab`, `Escape`, etc.) with optional modifiers |
| | `browser_scroll` | Scroll by `direction` (`up`/`down`/`left`/`right`) or pixel deltas |
| | `browser_select_option` | Select value in a `<select>` element by `elementId` |
| | `browser_upload_file` | Attach local file(s) to `<input type="file">` via CDP `DOM.setFileInputFiles` (Light DOM, Shadow DOM, same-origin iframes) |
| **Human-in-the-Loop** | `browser_request_human_takeover` | Pause tab for human login/2FA/CAPTCHA/payment; blocks until user clicks **Done** |
| | `browser_finish_task` | Display completion pill summary on controlled tab(s) |
| **Side Panel Queue** | `browser_get_pending_tasks` | Read tasks submitted by the user from Chrome's Side Panel |
| | `browser_update_task` | Update a Side Panel task's status (`running`, `completed`, `failed`) & summary |

---

## Security & Privacy Model

- **Localhost Only:** Hub binds strictly to `127.0.0.1:41923` (configurable via `AGY_MUSE_PORT` or `~/.gemini/antigravity-muse/config.json`).
- **Token & Origin Enforcement:** Random 24-byte hex Bearer token generated on first run (`mode 0600`). HTTP and WebSocket upgrades reject any `http://` or `https://` `Origin` with `403 Forbidden`, preventing cross-site WebSocket hijacking (CSWSH).
- **Zero-Click Local Pairing:** `POST /pair` requires either a `chrome-extension://` origin or the custom header `X-Antigravity-Muse-Client: chrome-extension` with non-cross-site `Sec-Fetch-Site`, which regular web pages cannot forge.
- **URL Prescreening & Blocklist:** Blocks `chrome://`, `chrome-extension://`, `edge://`, `file://`, `javascript:`, `data:` schemes unconditionally, plus customizable substring or `/regex/` blocklist rules editable directly in **Bridge & Safety Settings** (defaults include sign-in, PayPal, Stripe, checkout, bank, and password manager domains).
- **Agent Guardrails (`plugin/rules/AGENTS.md`):** Instructs Antigravity never to bypass login/2FA/CAPTCHA/payment gates and to confirm before irreversible external actions.

---

## Repository Layout

```text
antygravity-extension/
├── packages/
│   ├── shared/              # Wire protocol types, URL safety prescreening, AXTree reducer
│   ├── mcp-bridge/          # Stdio MCP server, multi-profile HTTP/WS Hub, ConversationService client
│   └── chrome-extension/    # MV3 extension (CDP 1.3 background worker, overlay, side panel, offscreen)
├── plugin/                  # Antigravity plugin template (plugin.json, SKILL.md, AGENTS.md, logo)
├── scripts/
│   ├── install-plugin.mjs   # Installs plugin + writes local absolute MCP entrypoint
│   └── package-extension.mjs# Builds minified release zip without source maps
└── docs/images/             # Documentation screenshots
```

---

## Troubleshooting

| Symptom | Cause & Fix |
| :--- | :--- |
| Side Panel shows **`Bridge offline — waiting for Antigravity…`** | Ensure `npm run install-plugin` has been run, the **Antigravity Muse** plugin is enabled in Antigravity Customizations, and you started a turn/conversation that initializes MCP. For standalone testing without Antigravity, run `node packages/mcp-bridge/dist/index.js --daemon`. |
| **`Multiple Chrome profiles are connected`** error on `browser_open_tab` | Pass the target `profileId` (copied from **This Chrome Profile → Copy ID**) in your prompt, or click **Pin Default** in one Chrome profile's Side Panel. |
| Extension shows old behavior after `git pull && npm run build` | Open `chrome://extensions` in **every** Chrome profile using the extension and click **Reload (↻)**. If you updated `mcp-bridge`, toggle the Antigravity plugin off and back on (or restart the MCP server). |
| Chrome shows *"Antigravity started debugging this browser"* bar | Normal Chrome security banner while `chrome.debugger` (CDP 1.3) is attached. Clicking **Cancel** opens a confirmation popup allowing you to either **Keep working** or **Disconnect tab**. |
| URL blocked error | Check **Bridge & Safety Settings → Blocked URL Patterns** in the Side Panel and remove/adjust any matching rule if you intentionally want automation on that domain. |

---

## License

This project is licensed under the **[PolyForm Noncommercial License 1.0.0](./LICENSE)** (`PolyForm-Noncommercial-1.0.0`).

- **Permitted:** Personal use, study, research, experimentation, hobby projects, and noncommercial organizations.
- **Not permitted without a separate commercial license:** Commercial use, resale, bundling in commercial products, or offering as a paid service/SaaS.
- **Required Notice:** Copies and derivative works must retain the license text and `Required Notice: Copyright (c) 2026 hoangnamtaichua-prog (https://github.com/hoangnamtaichua-prog/antygravity-extension)`.
- **Commercial Licensing:** Need to use this project commercially or in a business product? Contact the author:
  - Email: [hoangnamtaichua@gmail.com](mailto:hoangnamtaichua@gmail.com)
  - Telegram: [@jin_1608](https://t.me/jin_1608)
