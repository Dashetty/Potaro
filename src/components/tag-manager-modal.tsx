"use client";

import { useMemo, useState } from "react";
import { Check, Pencil, Search, Trash2, X } from "lucide-react";
import { Drawer } from "@/components/motion/drawer";
import { Button } from "@/components/motion/button/base";
import {
  TAG_DELIMITER,
  getTagParent,
  normalizeTag,
  type TagNode,
} from "@/lib/tags";

type TagManagerModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roots: TagNode[];
  flatCounts: Map<string, number>;
  allTags: string[];
  onRenameTag: (
    oldTag: string,
    newTag: string,
    includeChildren: boolean,
  ) => Promise<void> | void;
  onDeleteTag: (tag: string, includeChildren: boolean) => Promise<void> | void;
};

type FlatNode = {
  node: TagNode;
  depth: number;
};

function flattenTree(nodes: TagNode[], depth = 0): FlatNode[] {
  const result: FlatNode[] = [];
  for (const node of nodes) {
    result.push({ node, depth });
    if (node.children.length > 0) {
      result.push(...flattenTree(node.children, depth + 1));
    }
  }
  return result;
}

export function TagManagerModal({
  open,
  onOpenChange,
  roots,
  flatCounts,
  allTags,
  onRenameTag,
  onDeleteTag,
}: TagManagerModalProps) {
  const [search, setSearch] = useState("");
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [includeChildrenRename, setIncludeChildrenRename] = useState(true);
  const [confirmDeleteTag, setConfirmDeleteTag] = useState<string | null>(null);
  const [includeChildrenDelete, setIncludeChildrenDelete] = useState(true);
  const [busyTag, setBusyTag] = useState<string | null>(null);

  const flatNodes = useMemo(() => flattenTree(roots), [roots]);

  const visibleNodes = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    if (!needle) return flatNodes;
    return flatNodes.filter(({ node }) =>
      node.fullPath.toLocaleLowerCase().includes(needle),
    );
  }, [flatNodes, search]);

  const lowerExistingSet = useMemo(
    () => new Map(allTags.map((t) => [t.toLocaleLowerCase(), t])),
    [allTags],
  );

  const startEdit = (node: TagNode) => {
    setConfirmDeleteTag(null);
    setEditingTag(node.fullPath);
    setDraftName(node.fullPath);
    setIncludeChildrenRename(true);
  };

  const cancelEdit = () => {
    setEditingTag(null);
    setDraftName("");
  };

  const submitRename = async (node: TagNode) => {
    const normalized = normalizeTag(draftName, allTags);
    if (!normalized || normalized === node.fullPath) {
      cancelEdit();
      return;
    }
    setBusyTag(node.fullPath);
    try {
      await onRenameTag(
        node.fullPath,
        normalized,
        node.children.length > 0 ? includeChildrenRename : false,
      );
      cancelEdit();
    } finally {
      setBusyTag(null);
    }
  };

  const startDelete = (node: TagNode) => {
    setEditingTag(null);
    setConfirmDeleteTag(node.fullPath);
    setIncludeChildrenDelete(true);
  };

  const submitDelete = async (node: TagNode) => {
    setBusyTag(node.fullPath);
    try {
      await onDeleteTag(
        node.fullPath,
        node.children.length > 0 ? includeChildrenDelete : false,
      );
      setConfirmDeleteTag(null);
    } finally {
      setBusyTag(null);
    }
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      cancelEdit();
      setConfirmDeleteTag(null);
    }
    onOpenChange(next);
  };

  return (
    <Drawer
      open={open}
      onOpenChange={handleOpenChange}
      side="right"
      ariaLabel="Manage tags"
    >
      <div className="flex h-full flex-col">
        {/* Header */}
        <header className="shrink-0 border-b border-border px-5 pb-4 pt-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-mono text-[20px] leading-[140%] font-semibold tracking-[-0.5px] text-foreground">
                Manage tags
              </h2>
              <p className="mt-1 font-mono text-xs leading-[145%] text-muted-foreground">
                Rename, merge, or nest tags using{" "}
                <code className="rounded bg-white/10 px-1 text-foreground">
                  /
                </code>{" "}
                (e.g. AI/Tokens).
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleOpenChange(false)}
              aria-label="Close tag manager"
              className="grid size-8 shrink-0 place-items-center rounded-[3px] border border-white/10 bg-white/5 text-muted-foreground transition-colors hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </div>

          {/* Search input */}
          <div className="relative mt-3">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter tags…"
              aria-label="Filter tags"
              className="h-9 w-full rounded-[3px] border border-white/10 bg-white/5 pl-9 pr-3 font-mono text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground/60 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring/40"
            />
          </div>
        </header>

        {/* Hierarchical tag list */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3">
          {visibleNodes.length === 0 ? (
            <p className="px-2 py-8 text-center font-mono text-xs text-muted-foreground">
              {allTags.length === 0
                ? "No tags yet. Add tags to your bookmarks to organize them here."
                : "No tags match your filter."}
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {visibleNodes.map(({ node, depth }) => {
                const isEditing = editingTag === node.fullPath;
                const isDeleting = confirmDeleteTag === node.fullPath;
                const isBusy = busyTag === node.fullPath;
                const hasChildren = node.children.length > 0;
                const directCount = flatCounts.get(node.fullPath) ?? 0;

                // Live rename hint
                const normalizedDraft = isEditing
                  ? normalizeTag(draftName, allTags)
                  : "";
                const existingMatch =
                  isEditing &&
                  normalizedDraft &&
                  normalizedDraft.toLocaleLowerCase() !==
                    node.fullPath.toLocaleLowerCase()
                    ? lowerExistingSet.get(normalizedDraft.toLocaleLowerCase())
                    : undefined;
                const draftParent = isEditing
                  ? getTagParent(normalizedDraft)
                  : null;
                const currentParent = getTagParent(node.fullPath);
                const isNesting =
                  isEditing &&
                  normalizedDraft.includes(TAG_DELIMITER) &&
                  draftParent !== currentParent &&
                  !existingMatch;

                return (
                  <li
                    key={node.fullPath}
                    style={{ paddingLeft: `${Math.min(depth, 3) * 16}px` }}
                    className="rounded-[3px]"
                  >
                    <div className="flex flex-col gap-2 rounded-[3px] border border-white/10 bg-white/[0.03] px-3 py-2 transition-colors hover:bg-white/[0.06]">
                      {isEditing ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void submitRename(node);
                          }}
                          className="flex flex-col gap-2"
                        >
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={draftName}
                              onChange={(e) => setDraftName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  e.stopPropagation();
                                  cancelEdit();
                                }
                              }}
                              autoFocus
                              disabled={isBusy}
                              aria-label={`Rename ${node.fullPath}`}
                              className="h-8 min-w-0 flex-1 rounded-[3px] border border-primary/60 bg-background px-2 font-mono text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            />
                            <button
                              type="submit"
                              disabled={isBusy}
                              aria-label="Save tag name"
                              className="grid size-8 shrink-0 place-items-center rounded-[3px] bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                            >
                              <Check aria-hidden="true" className="size-4" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={cancelEdit}
                              aria-label="Cancel rename"
                              className="grid size-8 shrink-0 place-items-center rounded-[3px] border border-white/10 bg-white/5 text-muted-foreground hover:bg-white/10 hover:text-foreground disabled:opacity-50"
                            >
                              <X aria-hidden="true" className="size-4" />
                            </button>
                          </div>

                          {hasChildren ? (
                            <label className="flex cursor-pointer items-center gap-2 font-mono text-xs text-muted-foreground">
                              <input
                                type="checkbox"
                                checked={includeChildrenRename}
                                onChange={(e) =>
                                  setIncludeChildrenRename(e.target.checked)
                                }
                                className="accent-primary"
                              />
                              Also move sub-tags ({node.children.length})
                            </label>
                          ) : null}

                          {existingMatch ? (
                            <p className="font-mono text-xs text-preppy-rose">
                              Will merge into &ldquo;{existingMatch}&rdquo;
                            </p>
                          ) : isNesting && draftParent ? (
                            <p className="font-mono text-xs text-muted-foreground">
                              Will nest under &ldquo;{draftParent}&rdquo;
                            </p>
                          ) : null}
                        </form>
                      ) : isDeleting ? (
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono text-xs text-foreground">
                              Delete &ldquo;{node.fullPath}&rdquo;?
                            </span>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void submitDelete(node)}
                                className="rounded-[3px] bg-destructive px-2 py-1 font-mono text-xs font-medium text-destructive-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteTag(null)}
                                className="rounded-[3px] border border-white/10 bg-white/5 px-2 py-1 font-mono text-xs text-muted-foreground hover:bg-white/10 hover:text-foreground disabled:opacity-50"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                          {hasChildren ? (
                            <label className="flex cursor-pointer items-center gap-2 font-mono text-xs text-muted-foreground">
                              <input
                                type="checkbox"
                                checked={includeChildrenDelete}
                                onChange={(e) =>
                                  setIncludeChildrenDelete(e.target.checked)
                                }
                                className="accent-primary"
                              />
                              Also remove sub-tags ({node.children.length})
                            </label>
                          ) : null}
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="grid min-w-[26px] shrink-0 place-items-center rounded-[2px] bg-primary/90 px-1 py-0.5 font-mono text-[11px] tabular-nums text-primary-foreground">
                              {node.count}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate font-mono text-sm text-foreground">
                                {node.label}
                              </div>
                              {hasChildren && directCount !== node.count ? (
                                <div className="font-mono text-[10px] text-muted-foreground">
                                  {directCount} direct · {node.count} total
                                </div>
                              ) : depth > 0 && search.trim() ? (
                                <div className="truncate font-mono text-[10px] text-muted-foreground">
                                  {node.fullPath}
                                </div>
                              ) : null}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => startEdit(node)}
                              aria-label={`Rename ${node.fullPath}`}
                              title="Rename or nest tag"
                              className="grid size-7 place-items-center rounded-[3px] text-muted-foreground transition-colors hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <Pencil aria-hidden="true" className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => startDelete(node)}
                              aria-label={`Delete ${node.fullPath}`}
                              title="Delete tag"
                              className="grid size-7 place-items-center rounded-[3px] text-muted-foreground transition-colors hover:bg-destructive/20 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <Trash2 aria-hidden="true" className="size-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer tip */}
        <footer className="shrink-0 border-t border-border px-5 py-3.5">
          <div className="flex items-center justify-between gap-3">
            <p className="font-mono text-[11px] leading-relaxed text-muted-foreground">
              Tip: Group flat tags fast — rename{" "}
              <span className="text-foreground">AiTokens</span> →{" "}
              <span className="text-foreground">AI/Tokens</span>.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleOpenChange(false)}
              className="shrink-0 font-mono"
            >
              Done
            </Button>
          </div>
        </footer>
      </div>
    </Drawer>
  );
}
