setInterval(() => {
  try {
    void chrome.runtime.sendMessage({ type: 'offscreen.heartbeat' });
  } catch {
    // ignore
  }
}, 20000);
