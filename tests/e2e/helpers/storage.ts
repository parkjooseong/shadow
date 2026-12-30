import { expect, type Page } from '@playwright/test';
import type { AppState } from '../../../src/domain/types';

const storageKey = 'shadow.appState.v1';

// Rendering completes before the asynchronous Web Locks persistence queue.
export async function waitForStoredState(page: Page, matches: (state: AppState) => boolean) {
  let saved: { raw: string; state: AppState } | undefined;
  await expect.poll(async () => {
    const raw = await page.evaluate((key) => localStorage.getItem(key), storageKey);
    if (raw === null) return false;
    const state = JSON.parse(raw) as AppState;
    if (!matches(state)) return false;
    saved = { raw, state };
    return true;
  }, { message: 'Expected calendar changes to finish persisting before reading or reloading' }).toBe(true);
  return saved!;
}
