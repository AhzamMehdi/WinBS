// Mirrors the Rust DTOs in src-tauri/src/model.rs. Keep in sync.

export type EntryKind = "file" | "directory" | "link";
export type AccessStatus = "ok" | "denied" | "error";
export type ScanState = "scanned" | "notFollowed" | "notScanned";
export type ScanStatus = "running" | "completed" | "cancelled" | "failed";
export type ScanPhase = "enumerating" | "finalizing";
export type DriveType = "fixed" | "removable" | "network" | "optical" | "ramDisk" | "unknown";

export type Category =
  | "folder"
  | "video"
  | "audio"
  | "image"
  | "document"
  | "archive"
  | "executable"
  | "code"
  | "data"
  | "system"
  | "other";

export type SortKey = "size" | "name" | "type" | "modified";
export type KindFilter = "all" | "files" | "folders";

export interface Entry {
  id: number;
  parentId: number | null;
  name: string;
  kind: EntryKind;
  extension: string | null;
  category: Category;
  size: number;
  fileCount: number;
  dirCount: number;
  childCount: number;
  modifiedMs: number | null;
  createdMs: number | null;
  attributes: number;
  hidden: boolean;
  system: boolean;
  readOnly: boolean;
  scanState: ScanState;
  access: AccessStatus;
}

export interface ScanSummary {
  id: number;
  rootPath: string;
  rootEntryId: number | null;
  status: ScanStatus;
  startedAtMs: number;
  finishedAtMs: number | null;
  fileCount: number;
  dirCount: number;
  totalSize: number;
  errorCount: number;
  elevated: boolean;
  message: string | null;
}

export interface PartialItem {
  name: string;
  size: number;
  isDir: boolean;
}

export interface ScanProgress {
  scanId: number;
  rootPath: string;
  phase: ScanPhase;
  files: number;
  dirs: number;
  bytes: number;
  errors: number;
  currentPath: string;
  elapsedMs: number;
  topLevel: PartialItem[];
}

export type ScanEvent = ({ type: "progress" } & ScanProgress) | ({ type: "finished" } & ScanSummary);

export interface Aggregate {
  count: number;
  size: number;
}

export interface TreeNode {
  entry: Entry;
  children: TreeNode[];
  others: Aggregate | null;
}

export interface Crumb {
  id: number;
  name: string;
}

export interface ChildrenPage {
  items: Entry[];
  total: number;
  offset: number;
}

export interface LiveInfo {
  exists: boolean;
  size: number | null;
  allocatedSize: number | null;
  modifiedMs: number | null;
  changedSinceScan: boolean;
}

export interface EntryDetails {
  entry: Entry;
  path: string;
  parentPath: string | null;
  ancestors: Crumb[];
  live: LiveInfo;
}

export interface SearchHit {
  entry: Entry;
  path: string;
}

export interface SearchResult {
  hits: SearchHit[];
  truncated: boolean;
}

export interface DriveInfo {
  root: string;
  letter: string;
  label: string | null;
  filesystem: string | null;
  driveType: DriveType;
  totalBytes: number | null;
  freeBytes: number | null;
  usedBytes: number | null;
  available: boolean;
  error: string | null;
}

export interface SystemInfo {
  elevated: boolean;
  databasePath: string;
  version: string;
}

export interface AppError {
  code: string;
  message: string;
}
