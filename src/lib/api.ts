// Typed wrappers around the Rust commands. All filesystem, registry and shell access
// happens in Rust; the UI asks for data, shell actions, or a change that Rust re-checks.

import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AppError,
  Category,
  CleanResult,
  ChildrenPage,
  DriveInfo,
  DuplicateCandidates,
  EntryDetails,
  HitList,
  IconRequest,
  InstalledApp,
  Insights,
  JunkReport,
  KindFilter,
  RuleInfo,
  ScanEvent,
  ScanProgress,
  ScanSummary,
  SearchResult,
  SortKey,
  StartupItem,
  SystemDetails,
  SystemInfo,
  TreeNode,
  Verification,
  VorpUser,
  SignInOutcome,
} from "./types";

export function errorMessage(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String((e as AppError).message);
  return String(e);
}

export const api = {
  // VORP account (all network calls happen in Rust)
  vorpSession: () => invoke<VorpUser | null>("vorp_session"),
  vorpSignIn: (email: string, password: string) => invoke<SignInOutcome>("vorp_sign_in", { email, password }),
  vorpVerify2fa: (pendingToken: string, code: string) => invoke<SignInOutcome>("vorp_verify_2fa", { pendingToken, code }),
  vorpRequestCode: (email: string) => invoke<void>("vorp_request_code", { email }),
  vorpVerifyCode: (email: string, code: string) => invoke<SignInOutcome>("vorp_verify_code", { email, code }),
  vorpSignOut: () => invoke<void>("vorp_sign_out"),
  vorpReportUsage: () => invoke<void>("vorp_report_usage"),
  vorpOpenSite: () => invoke<void>("vorp_open_site"),
  checkUpdate: () => invoke<{ version: string; notes: string } | null>("check_update"),
  installUpdate: () => invoke<void>("install_update"),

  // Scanning and browsing
  systemInfo: () => invoke<SystemInfo>("get_system_info"),
  listDrives: () => invoke<DriveInfo[]>("list_drives"),
  listScans: () => invoke<ScanSummary[]>("list_scans"),
  activeScan: () => invoke<ScanProgress | null>("get_active_scan"),
  cancelScan: (scanId: number) => invoke<boolean>("cancel_scan", { scanId }),
  startScan: (path: string, threads: number | null, onEvent: (e: ScanEvent) => void) => {
    const channel = new Channel<ScanEvent>();
    channel.onmessage = onEvent;
    return invoke<number>("start_scan", { path, threads, onEvent: channel });
  },
  tree: (entryId: number, depth = 2, topLimit = 250, nestedLimit = 40) =>
    invoke<TreeNode>("get_tree", { entryId, depth, topLimit, nestedLimit }),
  children: (parentId: number, sort: SortKey, descending: boolean, offset: number, limit: number) =>
    invoke<ChildrenPage>("get_children", { parentId, sort, descending, offset, limit }),
  details: (entryId: number) => invoke<EntryDetails>("get_entry_details", { entryId }),
  search: (scanId: number, query: string, kind: KindFilter, category: Category | null, limit = 300) =>
    invoke<SearchResult>("search_entries", { scanId, query, kind, category, limit }),

  // Shell (read-only)
  icons: (requests: IconRequest[]) => invoke<(string | null)[]>("get_icons", { requests }),
  typeNames: (extensions: string[]) => invoke<{ extension: string; name: string }[]>("get_type_names", { extensions }),
  revealPath: (path: string) => invoke<void>("reveal_path", { path }),
  revealEntry: (entryId: number) => invoke<void>("reveal_entry", { entryId }),
  properties: (path: string) => invoke<void>("show_properties", { path }),
  entryProperties: (entryId: number) => invoke<void>("show_entry_properties", { entryId }),

  // Window and app
  setWindowTheme: (theme: "system" | "light" | "dark") => invoke<void>("set_window_theme", { theme }),
  appReady: () => invoke<void>("app_ready"),
  quit: () => invoke<void>("quit_app"),
  restartAsAdmin: () => invoke<boolean>("restart_as_admin"),
  clearScanHistory: () => invoke<number>("clear_scan_history"),
  systemDetails: () => invoke<SystemDetails>("get_system_details"),
  accentPalette: () => invoke<string[] | null>("get_accent_palette"),

  // Tools
  installedApps: () => invoke<InstalledApp[]>("list_installed_apps"),
  startupItems: () => invoke<StartupItem[]>("list_startup_items"),
  setStartupEnabled: (id: string, enabled: boolean) => invoke<StartupItem>("set_startup_enabled", { id, enabled }),
  cleanJunk: (ids: string[]) => invoke<{ result: CleanResult; report: JunkReport }>("clean_junk", { ids }),
  recyclePaths: (paths: string[]) => invoke<number>("recycle_paths", { paths }),
  uninstallApp: (id: string) => invoke<void>("uninstall_app", { id }),
  junkReport: () => invoke<JunkReport | null>("get_junk_report"),
  measureJunk: () => invoke<JunkReport>("measure_junk"),
  largeFiles: (scanId: number, minSize: number, category: Category | null, limit: number, includeProtected: boolean) =>
    invoke<HitList>("find_large_files", { scanId, minSize, category, limit, includeProtected }),
  duplicates: (scanId: number, minSize: number, limit: number, includeProtected: boolean) =>
    invoke<DuplicateCandidates>("find_duplicates", { scanId, minSize, limit, includeProtected }),
  verifyDuplicates: (scanId: number, entryIds: number[], onProgress: (done: number, total: number) => void) => {
    const channel = new Channel<{ bytesDone: number; bytesTotal: number }>();
    channel.onmessage = (p) => onProgress(p.bytesDone, p.bytesTotal);
    return invoke<Verification>("verify_duplicates", { scanId, entryIds, onProgress: channel });
  },
  cancelVerification: () => invoke<void>("cancel_duplicate_verification"),
  emptyFolders: (scanId: number, limit: number, includeProtected: boolean) =>
    invoke<HitList>("find_empty_folders", { scanId, limit, includeProtected }),
  insights: (scanId: number) => invoke<Insights>("get_insights", { scanId }),
  safetyRules: () => invoke<RuleInfo[]>("list_safety_rules"),
  locatePath: (path: string) => invoke<{ scanId: number; entryId: number } | null>("locate_path", { path }),
};
