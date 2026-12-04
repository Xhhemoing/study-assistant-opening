"use client";

import { createContext, useContext } from "react";

export type WorkspaceLayout = {
  focusMode: boolean;
  setFocusMode: (next: boolean) => void;
  toggleFocusMode: () => void;
  /** True when a right-side SPLIT_WORKBENCH is open; collapses desktop nav rail to preserve <= 2 columns. */
  workbenchOpen?: boolean;
  setWorkbenchOpen?: (next: boolean) => void;
};

/** Shell and the mounted learning workspace share the same explicit focus & split-workbench choice. */
export const WorkspaceLayoutContext = createContext<WorkspaceLayout>({
  focusMode: false,
  setFocusMode: () => {},
  toggleFocusMode: () => {},
  workbenchOpen: false,
  setWorkbenchOpen: () => {},
});

export function useWorkspaceLayout(): WorkspaceLayout {
  return useContext(WorkspaceLayoutContext);
}
