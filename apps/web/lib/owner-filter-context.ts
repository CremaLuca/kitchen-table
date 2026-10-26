'use client';

import { createContext, useContext } from 'react';
import type { OwnerRef } from './types';

export const ownerKey = (o: OwnerRef) => `${o.ownerType}:${o.ownerId}`;

export interface OwnerFilterState {
  /** Owner keys to show; null = everything you can read. */
  selected: string[] | null;
  setSelected: (next: string[] | null) => void;
  /** Value for the `owners` query parameter; undefined = do not narrow. */
  param: string | undefined;
  /** False until the stored choice is read, so views do not fetch twice. */
  ready: boolean;
}

export const OwnerFilterContext = createContext<OwnerFilterState>({
  selected: null,
  setSelected: () => {},
  param: undefined,
  ready: true,
});

export const useOwnerFilter = () => useContext(OwnerFilterContext);
