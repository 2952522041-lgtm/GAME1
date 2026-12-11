import { expect, it } from 'vitest';

// R6a temporary probe (failure-path branch only): proves the Pages workflow blocks
// build/upload/deploy when the regression suite exits non-zero. Never merge to main.
it('deliberately fails to exercise the Pages test gate', () => {
  expect(1).toBe(2);
});
