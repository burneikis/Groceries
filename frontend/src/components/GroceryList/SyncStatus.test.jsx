import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import SyncStatus from './SyncStatus';
import useStore from '../../store/useStore';

const set = (state) =>
  useStore.setState({ isOnline: true, pendingSyncs: 0, syncing: false, syncBlocked: false, ...state });

beforeEach(() => set({}));

describe('SyncStatus', () => {
  it('shows nothing when the list is in sync', () => {
    const { container } = render(<SyncStatus />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows how many changes are waiting while offline', () => {
    set({ isOnline: false, pendingSyncs: 3 });
    render(<SyncStatus />);
    expect(screen.getByRole('status')).toHaveTextContent('Offline, 3 changes waiting');
  });

  it('shows Syncing while catching up', () => {
    set({ syncing: true });
    render(<SyncStatus />);
    expect(screen.getByRole('status')).toHaveTextContent('Syncing');
  });
});
