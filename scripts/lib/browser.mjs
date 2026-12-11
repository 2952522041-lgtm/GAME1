// Shared launch config for the measurement scripts.
// Fixed conditions replicated from the original audit: system Chromium, 900 × 600 window,
// software (SwiftShader) rendering, a fresh user-data dir per launch.
import { chromium } from 'playwright';

export const CHROME = process.env.SUB07_CHROME ?? '/home/yusicheng/.local/bin/google-chrome';
export const VIEWPORT = { width: 900, height: 600 };

export async function launchChrome({ headless = true } = {}) {
  return chromium.launch({
    executablePath: CHROME,
    headless,
    args: ['--use-angle=swiftshader', '--disable-dev-shm-usage'],
  });
}

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function fmt(ms) {
  return ms == null ? 'n/a' : `${ms.toFixed(0)} ms`;
}
