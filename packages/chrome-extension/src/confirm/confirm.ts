const params = new URLSearchParams(location.search);
const tabId = Number(params.get('tabId'));

async function respond(decision: 'keep' | 'stop'): Promise<void> {
  if (Number.isFinite(tabId)) {
    await chrome.runtime.sendMessage({
      type: 'confirm.decision',
      tabId,
      decision
    });
  }
  window.close();
}

document.getElementById('keep')?.addEventListener('click', () => void respond('keep'));
document.getElementById('stop')?.addEventListener('click', () => void respond('stop'));
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.close();
});
