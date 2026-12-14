"use client";

import { createContext, useContext } from "react";

export type OpeningAccountContextValue = Readonly<{
  userLabel: string;
  dueCount: number | null;
  pendingCount: number | null;
  openAccountMenu: () => void;
}>;

export const OpeningAccountContext = createContext<OpeningAccountContextValue | null>(null);

export function useOpeningAccount(): OpeningAccountContextValue | null {
  return useContext(OpeningAccountContext);
}
