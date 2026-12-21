// The "work on any page" checkbox: an optional permission, so Chrome keeps its state, not we.
import { errorText } from '../shared/engine-text.ts';

const ALL_SITES = { origins: ['<all_urls>'] };

export async function connectSiteAccess(
  checkbox: HTMLInputElement,
  onError: (message: string) => void,
): Promise<void> {
  const refresh = async () => {
    checkbox.checked = await chrome.permissions.contains(ALL_SITES);
  };
  checkbox.addEventListener('change', async () => {
    try {
      if (checkbox.checked) await chrome.permissions.request(ALL_SITES);
      else await chrome.permissions.remove(ALL_SITES);
    } catch (e) {
      onError(errorText(e));
    }
    await refresh();
  });
  await refresh();
}
