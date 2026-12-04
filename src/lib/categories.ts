import type { Category, Entry, SafetyLevel } from "./types";

export const CATEGORY_LABELS: Record<Category, string> = {
  folder: "Folders",
  video: "Video",
  audio: "Audio",
  image: "Pictures",
  document: "Documents",
  archive: "Archives and disk images",
  executable: "Programs and libraries",
  code: "Code and settings",
  data: "Data and logs",
  system: "System files",
  other: "Other",
};

export const FILE_CATEGORIES: Category[] = ["video", "audio", "image", "document", "archive", "executable", "code", "data", "system", "other"];

/*
  Treemap colours: one traditional hue per file type, defined as --cat-* in index.css for
  light and dark. Nine hues cannot all stay apart for colour-blind readers when any two
  can touch, so the type is never carried by colour alone: tiles are labelled, the
  tooltip names the type, and the legend can isolate one type.
*/
export const CATEGORY_VARS: Record<Category, string> = {
  folder: "--tm-folder",
  video: "--cat-video",
  audio: "--cat-audio",
  image: "--cat-image",
  document: "--cat-document",
  archive: "--cat-archive",
  executable: "--cat-executable",
  code: "--cat-code",
  data: "--cat-data",
  system: "--cat-system",
  other: "--cat-other",
};

/** Order of Entry.categoryBytes. Must match Category::FILE_CATEGORIES in categories.rs. */
export const BYTES_ORDER: Category[] = ["video", "audio", "image", "document", "archive", "executable", "code", "data", "system"];

export interface Share {
  category: Category;
  bytes: number;
}

/** What an entry holds by type, largest first; folders include an "other" remainder. */
export function breakdown(e: Entry): Share[] {
  if (e.kind === "file") return e.size > 0 ? [{ category: e.category, bytes: e.size }] : [];
  if (e.kind !== "directory") return [];
  const out: Share[] = [];
  let known = 0;
  BYTES_ORDER.forEach((category, i) => {
    const bytes = e.categoryBytes?.[i] ?? 0;
    known += bytes;
    if (bytes > 0) out.push({ category, bytes });
  });
  const rest = e.size - known;
  if (rest > 0) out.push({ category: "other", bytes: rest });
  return out.sort((a, b) => b.bytes - a.bytes);
}

export const SAFETY_LABELS: Record<SafetyLevel, string> = {
  safe: "Generally safe",
  review: "Review first",
  protected: "Protected",
};

export const SAFETY_VARS: Record<SafetyLevel, string> = {
  safe: "--tm-safe",
  review: "--tm-review",
  protected: "--tm-protected",
};
