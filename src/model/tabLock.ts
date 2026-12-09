// Which project each browser tab has open, so the same project is never edited in two tabs at
// once (the later tab would overwrite the other's work). Tabs ask each other over a
// BroadcastChannel; a tab that opens a project another tab is editing opens it read-only.

import { currentProjectId, readOnly } from './state';

type Message = { type: 'ask'; id: string; from: string } | { type: 'have'; id: string; to: string } | { type: 'released'; id: string };

const tab = Math.random().toString(36).slice(2);
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('bct-projects');
const waiting = new Map<string, () => void>();
let releasedHandler: ((id: string) => void) | null = null;

channel?.addEventListener('message', (e: MessageEvent<Message>) => {
  const m = e.data;
  if (m.type === 'ask' && m.id === currentProjectId() && !readOnly) channel.postMessage({ type: 'have', id: m.id, to: m.from } satisfies Message);
  else if (m.type === 'have' && m.to === tab) waiting.get(m.id)?.();
  else if (m.type === 'released') releasedHandler?.(m.id);
});

/** Whether another tab is editing this project (asks the other tabs; answers come within moments). */
export function openElsewhere(id: string): Promise<boolean> {
  if (!channel) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      resolve(false);
    }, 250);
    waiting.set(id, () => {
      clearTimeout(timer);
      waiting.delete(id);
      resolve(true);
    });
    channel.postMessage({ type: 'ask', id, from: tab } satisfies Message);
  });
}

/** Tells the other tabs that this tab no longer edits the project (closed it, or the tab closes). */
export function releaseProject(id: string | null) {
  if (id && !readOnly) channel?.postMessage({ type: 'released', id } satisfies Message);
}

/** Called when another tab stopped editing a project (a read-only tab may then edit it). */
export function onProjectReleased(fn: (id: string) => void) {
  releasedHandler = fn;
}
