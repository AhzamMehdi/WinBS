// Typed wrappers around the Tauri commands exposed by the Rust backend.
// All filesystem access happens in Rust; the frontend only requests data.

import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AppError,
  Category,
  ChildrenPage,
  DriveInfo,
  EntryDetails,
  KindFilter,
  ScanEvent,
  ScanProgress,
  ScanSummary,
  SearchResult,
  SortKey,
  SystemInfo,
  TreeNode,
} from "./types";

export function errorMessage(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String((e as AppError).message);
  return String(e);
}

export const api = {
  systemInfo: () => invoke<SystemInfo>("get_system_info"),
  listDrives: () => invoke<DriveInfo[]>("list_drives"),
  listScans: () => invoke<ScanSummary[]>("list_scans"),
  getScan: (scanId: number) => invoke<ScanSummary>("get_scan", { scanId }),
  activeScan: () => invoke<ScanProgress | null>("get_active_scan"),
  cancelScan: (scanId: number) => invoke<boolean>("cancel_scan", { scanId }),

  startScan: (path: string, onEvent: (e: ScanEvent) => void) => {
    const channel = new Channel<ScanEvent>();
    channel.onmessage = onEvent;
    return invoke<number>("start_scan", { path, onEvent: channel });
  },

  tree: (entryId: number, depth = 2, topLimit = 250, nestedLimit = 40) =>
    invoke<TreeNode>("get_tree", { entryId, depth, topLimit, nestedLimit }),

  children: (parentId: number, sort: SortKey, descending: boolean, offset: number, limit: number) =>
    invoke<ChildrenPage>("get_children", { parentId, sort, descending, offset, limit }),

  details: (entryId: number) => invoke<EntryDetails>("get_entry_details", { entryId }),

  search: (scanId: number, query: string, kind: KindFilter, category: Category | null, limit = 200) =>
    invoke<SearchResult>("search_entries", { scanId, query, kind, category, limit }),
};
