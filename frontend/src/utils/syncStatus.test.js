import { describe, expect, it } from 'vitest';
import { syncStatusLabel } from './syncStatus';

const label = (state) =>
  syncStatusLabel({ isOnline: true, pendingSyncs: 0, syncing: false, syncBlocked: false, ...state });

describe('syncStatusLabel', () => {
  it('says nothing when everything is in sync', () => {
    expect(label({})).toBeNull();
  });

  it('counts the changes waiting while offline', () => {
    expect(label({ isOnline: false, pendingSyncs: 3 })).toEqual({ kind: 'offline', text: 'Offline, 3 changes waiting' });
    expect(label({ isOnline: false, pendingSyncs: 1 }).text).toBe('Offline, 1 change waiting');
  });

  it('says offline even with nothing waiting', () => {
    expect(label({ isOnline: false })).toEqual({ kind: 'offline', text: 'Offline' });
  });

  it('treats one bar of signal that lets nothing through as offline', () => {
    expect(label({ pendingSyncs: 2, syncBlocked: true }).text).toBe('Offline, 2 changes waiting');
  });

  it('says syncing while changes are being sent or the list is catching up', () => {
    expect(label({ pendingSyncs: 2 })).toEqual({ kind: 'syncing', text: 'Syncing' });
    expect(label({ syncing: true })).toEqual({ kind: 'syncing', text: 'Syncing' });
  });
});
