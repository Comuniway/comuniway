'use client';

import { createContext, useContext } from 'react';

// undefined while the session is resolving, null for a confirmed guest.
export const ViewerIdContext = createContext<string | null | undefined>(
  undefined,
);

export const useViewerId = () => useContext(ViewerIdContext);
