import type { Bookmark } from "@/lib/types";

export const TAG_DELIMITER = "/";
export const UNTAGGED_FILTER = "__untagged__";
export const MAX_TAG_DEPTH = 3;

export type TagNode = {
  fullPath: string;
  label: string;
  count: number;
  directCount: number;
  children: TagNode[];
};

export type TagTree = {
  roots: TagNode[];
  nodeMap: Map<string, TagNode>;
  flatCounts: Map<string, number>;
  allTags: string[];
  untaggedCount: number;
};

/** Split a tag path on `/`, trim segments, and drop empty segments. */
export function splitTag(tag: string): string[] {
  return tag
    .split(TAG_DELIMITER)
    .map((segment) => segment.trim())
    .filter(Boolean);
}

/** Return the first segment of a tag path, or `""` if empty. */
export function getTagRoot(tag: string): string {
  return splitTag(tag)[0] ?? "";
}

/** Return the parent path joined by `/`, or `null` if top-level or empty. */
export function getTagParent(tag: string): string | null {
  const segments = splitTag(tag);
  if (segments.length <= 1) return null;
  return segments.slice(0, -1).join(TAG_DELIMITER);
}

/** Return the final segment of a tag path, or `""` if empty. */
export function getTagLeaf(tag: string): string {
  const segments = splitTag(tag);
  return segments[segments.length - 1] ?? "";
}

/**
 * Normalize a raw tag string:
 * - trims and strips commas
 * - splits on `/`, trims segments, drops empties, caps at `MAX_TAG_DEPTH`
 * - when `existingTags` is provided, preserves canonical casing for any
 *   case-insensitive matching ancestor or full path prefix
 */
export function normalizeTag(raw: string, existingTags?: string[]): string {
  const cleaned = raw.replace(/,/g, "").trim();
  const segments = splitTag(cleaned).slice(0, MAX_TAG_DEPTH);
  if (segments.length === 0) return "";

  if (existingTags && existingTags.length > 0) {
    const canonicalByPath = new Map<string, string>();
    for (const existing of existingTags) {
      const existingSegments = splitTag(existing);
      for (let i = 0; i < existingSegments.length; i++) {
        const prefixPath = existingSegments
          .slice(0, i + 1)
          .join(TAG_DELIMITER);
        const key = prefixPath.toLowerCase();
        if (!canonicalByPath.has(key)) {
          canonicalByPath.set(key, existingSegments[i]);
        }
      }
    }

    const normalizedSegments: string[] = [];
    for (let i = 0; i < segments.length; i++) {
      const candidateKey = segments
        .slice(0, i + 1)
        .map((s) => s.toLowerCase())
        .join(TAG_DELIMITER);
      normalizedSegments.push(canonicalByPath.get(candidateKey) ?? segments[i]);
    }
    return normalizedSegments.join(TAG_DELIMITER);
  }

  return segments.join(TAG_DELIMITER);
}

/** Return true when `bookmarkTag` equals `filterTag` or is a descendant of it. */
export function tagMatchesFilter(
  bookmarkTag: string,
  filterTag: string,
): boolean {
  return (
    bookmarkTag === filterTag ||
    bookmarkTag.startsWith(`${filterTag}${TAG_DELIMITER}`)
  );
}

/**
 * Return true when a bookmark satisfies all active tag filters (AND semantics).
 * `UNTAGGED_FILTER` requires `bookmark.tags.length === 0` and cannot match
 * alongside other selected tags.
 */
export function bookmarkMatchesFilters(
  bookmark: Bookmark,
  activeTags: string[],
): boolean {
  if (activeTags.length === 0) return true;

  if (activeTags.includes(UNTAGGED_FILTER)) {
    return activeTags.length === 1 && bookmark.tags.length === 0;
  }

  return activeTags.every((filterTag) =>
    bookmark.tags.some((bookmarkTag) =>
      tagMatchesFilter(bookmarkTag, filterTag),
    ),
  );
}

function sortNodes(nodes: TagNode[]): void {
  nodes.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.label.localeCompare(b.label);
  });
  for (const node of nodes) {
    if (node.children.length > 0) {
      sortNodes(node.children);
    }
  }
}

/**
 * Build a hierarchical tag tree with rolled-up unique bookmark counts.
 * A bookmark tagged with both `AI/Skills` and `AI/Tokens` counts once under `AI`.
 */
export function buildTagTree(bookmarks: Bookmark[]): TagTree {
  const nodeMap = new Map<string, TagNode>();
  const flatCounts = new Map<string, number>();
  const roots: TagNode[] = [];
  let untaggedCount = 0;

  const ensureNode = (segments: string[], depthIndex: number): TagNode => {
    const fullPath = segments.slice(0, depthIndex + 1).join(TAG_DELIMITER);
    const existing = nodeMap.get(fullPath);
    if (existing) return existing;

    const node: TagNode = {
      fullPath,
      label: segments[depthIndex],
      count: 0,
      directCount: 0,
      children: [],
    };
    nodeMap.set(fullPath, node);

    if (depthIndex === 0) {
      roots.push(node);
    } else {
      const parent = ensureNode(segments, depthIndex - 1);
      parent.children.push(node);
    }

    return node;
  };

  for (const bookmark of bookmarks) {
    if (bookmark.tags.length === 0) {
      untaggedCount += 1;
      continue;
    }

    const seenExact = new Set<string>();
    const seenAncestors = new Set<string>();

    for (const rawTag of bookmark.tags) {
      const segments = splitTag(rawTag);
      if (segments.length === 0) continue;

      const exactPath = segments.join(TAG_DELIMITER);
      if (!seenExact.has(exactPath)) {
        seenExact.add(exactPath);
        flatCounts.set(exactPath, (flatCounts.get(exactPath) ?? 0) + 1);
        const exactNode = ensureNode(segments, segments.length - 1);
        exactNode.directCount += 1;
      }

      for (let i = 0; i < segments.length; i++) {
        const ancestorPath = segments.slice(0, i + 1).join(TAG_DELIMITER);
        if (!seenAncestors.has(ancestorPath)) {
          seenAncestors.add(ancestorPath);
          const ancestorNode = ensureNode(segments, i);
          ancestorNode.count += 1;
        }
      }
    }
  }

  sortNodes(roots);

  const allTags = [...flatCounts.entries()]
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0]);
    })
    .map(([tag]) => tag);

  return { roots, nodeMap, flatCounts, allTags, untaggedCount };
}

/**
 * Pure optimistic helper mirroring the `bulk_rename_tag` Postgres RPC.
 * - When `newTag` is null/empty, deletes `oldTag` (and children if `includeChildren`).
 * - Otherwise replaces exact `oldTag` with `newTag` and (if `includeChildren`)
 *   prefix `oldTag + "/"` with `newTag + "/"`, deduplicating while preserving order.
 */
export function applyLocalTagRename(
  bookmarks: Bookmark[],
  oldTag: string,
  newTag: string | null,
  includeChildren = true,
): Bookmark[] {
  const cleanOld = normalizeTag(oldTag);
  if (!cleanOld) return bookmarks;

  const cleanNew = newTag ? normalizeTag(newTag) : "";
  const oldPrefix = `${cleanOld}${TAG_DELIMITER}`;

  return bookmarks.map((bookmark) => {
    let changed = false;
    const seen = new Set<string>();
    const nextTags: string[] = [];

    for (const tag of bookmark.tags) {
      let nextTag: string | null = tag;

      if (tag === cleanOld) {
        nextTag = cleanNew || null;
        changed = true;
      } else if (includeChildren && tag.startsWith(oldPrefix)) {
        nextTag = cleanNew
          ? `${cleanNew}${TAG_DELIMITER}${tag.slice(oldPrefix.length)}`
          : null;
        changed = true;
      }

      if (nextTag) {
        if (!seen.has(nextTag)) {
          seen.add(nextTag);
          nextTags.push(nextTag);
        } else {
          changed = true;
        }
      }
    }

    return changed ? { ...bookmark, tags: nextTags } : bookmark;
  });
}
