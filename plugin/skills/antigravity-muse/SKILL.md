---
name: antigravity-muse
description: Operate the user's live Google Chrome browser through the Antigravity Muse Chrome Extension (Tab Groups, CDP Accessibility Tree, visual cursor, and human takeover overlay). Use when the user asks to browse using their logged-in Chrome browser, inspect open Chrome tabs, or execute tasks queued from the Chrome Side Panel.
---

# Antigravity Muse — Live Chrome Browser Agent

Use the `antigravity-muse` MCP tools (`browser_*`) to collaborate with the user inside their own Google Chrome browser.

## Multi-Profile Routing

Users may run multiple Chrome profiles simultaneously, each with its own unique `profileId` (e.g. `agp_8a3f9c12`) and optional label (`profileName`).

- If the user provides a `profileId` or profile label in their prompt, pass `profileId` on `browser_list_tabs`, `browser_open_tab`, and other `browser_*` calls so you always act on the exact requested Chrome profile.
- Call `browser_list_profiles` (or `browser_status`) to see all connected Chrome profiles, or `browser_set_default_profile` if the user asks to pin one as default.
- Every tab returned by `browser_list_tabs` includes `profileId` and `profileName`.

## Workflow

1. **Check status / profiles / tabs**: Call `browser_list_profiles` or `browser_list_tabs` first to verify connected Chrome profiles and discover `tabId`s.
2. **Pick up Side Panel tasks**: Call `browser_get_pending_tasks` if the user queued a request from Chrome's Side Panel, and update its status with `browser_update_task` (`running` -> `completed` / `failed`).
3. **Inspect before acting**:
   - Call `browser_get_ax_tree` (optionally `interactiveOnly: true`) to get element refs `[e1]`, `[e2]`, ... and coordinates.
   - Call `browser_screenshot` whenever visual layout or verification matters.
4. **Act cleanly**: Use `browser_click`, `browser_type`, `browser_select_option`, `browser_upload_file` (attaches local files directly to `<input type="file">` via CDP across light DOM / Shadow DOM without opening the OS file picker), `browser_scroll`, `browser_press_key`, and `browser_wait_for`. Every controlled tab is automatically placed in Chrome's `Antigravity` tab group with a live takeover overlay.
5. **Human-in-the-loop takeover**:
   - Whenever a step requires login, 2FA, CAPTCHA, payment, or user confirmation, call `browser_request_human_takeover(tabId, reason)`. This activates the tab, shows **"You're in control"** + a **Done** button on the Chrome overlay, and waits until the user finishes and clicks **Done**.
6. **Wrap up**: Call `browser_finish_task` with a brief summary (or `browser_disconnect_tab` when done if the user wants the overlay removed).
