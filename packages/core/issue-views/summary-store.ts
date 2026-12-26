"use client";

import { create } from "zustand";

interface IssueViewSummaryDialogState {
  viewId: string | null;
  mode: "view" | "update";
  open: (viewId: string, mode?: "view" | "update") => void;
  close: () => void;
}

export const useIssueViewSummaryDialogStore = create<IssueViewSummaryDialogState>((set) => ({
  viewId: null,
  mode: "view",
  open: (viewId, mode = "view") => set({ viewId, mode }),
  close: () => set({ viewId: null }),
}));
