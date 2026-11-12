import type { Category } from "./types";

export const CATEGORY_LABELS: Record<Category, string> = {
  folder: "Folders",
  video: "Video",
  audio: "Audio",
  image: "Images",
  document: "Documents",
  archive: "Archives & images",
  executable: "Programs & libraries",
  code: "Code & config",
  data: "Data & logs",
  system: "System",
  other: "Other",
};

export const FILE_CATEGORIES: Category[] = [
  "video",
  "audio",
  "image",
  "document",
  "archive",
  "executable",
  "code",
  "data",
  "system",
  "other",
];

/** CSS variable holding the category colour (defined per theme in index.css). */
export function categoryVar(c: Category): string {
  return `--cat-${c}`;
}

/** Resolve all category colours for canvas drawing (canvas can't read CSS vars directly). */
export function resolveCategoryColors(el: Element): Record<Category, string> {
  const cs = getComputedStyle(el);
  const out = {} as Record<Category, string>;
  for (const c of [...FILE_CATEGORIES, "folder"] as Category[]) {
    out[c] = cs.getPropertyValue(categoryVar(c)).trim() || "#888";
  }
  return out;
}
