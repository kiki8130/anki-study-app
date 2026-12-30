import { describe, expect, it } from 'vitest';
import { getSyncState, syncNow } from '../syncService';

describe('syncNow のフィードバック', () => {
  it('未設定でも無言で終わらず、理由を返して状態にも残す', async () => {
    const result = await syncNow(true);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('未設定');
    const state = getSyncState();
    expect(state.status).toBe('not-configured');
    expect(state.statusMessage).toContain('未設定');
    expect(state.errorMessage).toContain('未設定');
  });
});
