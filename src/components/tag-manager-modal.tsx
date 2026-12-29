"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import {
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CornerLeftUp,
  GripVertical,
  Pencil,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Drawer } from "@/components/motion/drawer";
import { Button } from "@/components/motion/button/base";
import {
  MAX_TAG_DEPTH,
  TAG_DELIMITER,
  getTagLeaf,
  getTagParent,
  normalizeTag,
  splitTag,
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

function getSubtreeHeight(node: TagNode): number {
  if (node.children.length === 0) return 1;
  let max = 0;
  for (const child of node.children) {
    const h = getSubtreeHeight(child);
    if (h > max) max = h;
  }
  return 1 + max;
}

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

function flattenVisible(
  nodes: TagNode[],
  collapsed: Set<string>,
  depth = 0,
): FlatNode[] {
  const result: FlatNode[] = [];
  for (const node of nodes) {
    result.push({ node, depth });
    if (node.children.length > 0 && !collapsed.has(node.fullPath)) {
      result.push(...flattenVisible(node.children, collapsed, depth + 1));
    }
  }
  return result;
}

const EDGE_PX = 64;
const MAX_SCROLL_SPEED = 16;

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
  const [draggingTag, setDraggingTag] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null); // tag fullPath or "__root__"
  const [collapsedTags, setCollapsedTags] = useState<Set<string>>(
    () => new Set(),
  );

  const listRef = useRef<HTMLDivElement>(null);
  const autoScrollVelocityRef = useRef(0);
  const autoScrollRafRef = useRef<number | null>(null);

  const stopAutoScroll = () => {
    autoScrollVelocityRef.current = 0;
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  };

  useEffect(() => () => stopAutoScroll(), []);

  const updateAutoScroll = (clientY: number) => {
    const el = listRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();

    let velocity = 0;
    if (clientY < rect.top + EDGE_PX) {
      const dist = rect.top + EDGE_PX - clientY;
      velocity = -Math.max(
        4,
        Math.min(MAX_SCROLL_SPEED, (dist / EDGE_PX) * MAX_SCROLL_SPEED),
      );
    } else if (clientY > rect.bottom - EDGE_PX) {
      const dist = clientY - (rect.bottom - EDGE_PX);
      velocity = Math.max(
        4,
        Math.min(MAX_SCROLL_SPEED, (dist / EDGE_PX) * MAX_SCROLL_SPEED),
      );
    }

    autoScrollVelocityRef.current = velocity;
    if (velocity === 0) {
      stopAutoScroll();
      return;
    }

    if (autoScrollRafRef.current === null) {
      const step = () => {
        const scroller = listRef.current;
        const v = autoScrollVelocityRef.current;
        if (!scroller || v === 0) {
          autoScrollRafRef.current = null;
          return;
        }
        scroller.scrollTop += v;
        autoScrollRafRef.current = requestAnimationFrame(step);
      };
      autoScrollRafRef.current = requestAnimationFrame(step);
    }
  };

  const flatNodes = useMemo(() => flattenTree(roots), [roots]);

  const collapsiblePaths = useMemo(
    () =>
      flatNodes
        .filter(({ node }) => node.children.length > 0)
        .map(({ node }) => node.fullPath),
    [flatNodes],
  );

  const allCollapsed =
    collapsiblePaths.length > 0 &&
    collapsiblePaths.every((p) => collapsedTags.has(p));

  const toggleCollapse = (fullPath: string) => {
    setCollapsedTags((prev) => {
      const next = new Set(prev);
      if (next.has(fullPath)) next.delete(fullPath);
      else next.add(fullPath);
      return next;
    });
  };

  const toggleCollapseAll = () => {
    setCollapsedTags(() =>
      allCollapsed ? new Set() : new Set(collapsiblePaths),
    );
  };

  const nodeByPath = useMemo(() => {
    const map = new Map<string, TagNode>();
    for (const { node } of flatNodes) {
      map.set(node.fullPath, node);
    }
    return map;
  }, [flatNodes]);

  const canDropOn = (sourcePath: string, targetPath: string): boolean => {
    if (sourcePath === targetPath) return false;
    if (targetPath.startsWith(sourcePath + TAG_DELIMITER)) return false;
    if (getTagParent(sourcePath) === targetPath) return false;
    const sourceNode = nodeByPath.get(sourcePath);
    if (!sourceNode) return false;
    const targetDepth = splitTag(targetPath).length;
    const subtreeHeight = getSubtreeHeight(sourceNode);
    return targetDepth + subtreeHeight <= MAX_TAG_DEPTH;
  };

  const draggingIsNested = draggingTag
    ? getTagParent(draggingTag) !== null
    : false;

  const resetDrag = () => {
    stopAutoScroll();
    setDraggingTag(null);
    setDropTarget(null);
  };

  const handleDragStart = (
    event: DragEvent<HTMLDivElement>,
    fullPath: string,
  ) => {
    setDraggingTag(fullPath);
    setDropTarget(null);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", fullPath);
  };

  const handleDragOverTarget = (
    event: DragEvent<HTMLElement>,
    targetPath: string,
  ) => {
    const source = draggingTag;
    if (!source || !canDropOn(source, targetPath)) {
      event.dataTransfer.dropEffect = "none";
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dropTarget !== targetPath) setDropTarget(targetPath);
  };

  const handleDropOnTarget = async (
    event: DragEvent<HTMLElement>,
    targetPath: string,
  ) => {
    event.preventDefault();
    const source =
      draggingTag || event.dataTransfer.getData("text/plain").trim();
    resetDrag();
    if (!source || !canDropOn(source, targetPath)) return;

    const leaf = getTagLeaf(source);
    const nextPath = normalizeTag(
      `${targetPath}${TAG_DELIMITER}${leaf}`,
      allTags,
    );
    if (!nextPath || nextPath === source) return;

    const sourceNode = nodeByPath.get(source);
    setBusyTag(source);
    try {
      await onRenameTag(
        source,
        nextPath,
        Boolean(sourceNode && sourceNode.children.length > 0),
      );
    } finally {
      setBusyTag(null);
    }
  };

  const handleDropToRoot = async (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    const source =
      draggingTag || event.dataTransfer.getData("text/plain").trim();
    resetDrag();
    if (!source || !getTagParent(source)) return;

    const nextPath = normalizeTag(getTagLeaf(source), allTags);
    if (!nextPath || nextPath === source) return;

    const sourceNode = nodeByPath.get(source);
    setBusyTag(source);
    try {
      await onRenameTag(
        source,
        nextPath,
        Boolean(sourceNode && sourceNode.children.length > 0),
      );
    } finally {
      setBusyTag(null);
    }
  };

  const visibleNodes = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    if (!needle) return flattenVisible(roots, collapsedTags);
    return flatNodes.filter(({ node }) =>
      node.fullPath.toLocaleLowerCase().includes(needle),
    );
  }, [roots, collapsedTags, flatNodes, search]);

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
      resetDrag();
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
      <div
        className="flex h-full flex-col"
        onDragOver={(e) => {
          if (draggingTag) {
            e.preventDefault();
            updateAutoScroll(e.clientY);
          }
        }}
      >
        {/* Header */}
        <header className="shrink-0 border-b border-border px-5 pb-4 pt-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-mono text-[20px] leading-[140%] font-semibold tracking-[-0.5px] text-foreground">
                Manage tags
              </h2>
              <p className="mt-1 font-mono text-xs leading-[145%] text-muted-foreground">
                Drag any tag onto another to nest it, or use{" "}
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

          {/* Search input + Collapse/Expand all */}
          <div className="mt-3 flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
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
            {collapsiblePaths.length > 0 ? (
              <button
                type="button"
                onClick={toggleCollapseAll}
                aria-label={allCollapsed ? "Expand all tags" : "Collapse all tags"}
                title={allCollapsed ? "Expand all" : "Collapse all"}
                className="grid size-9 shrink-0 place-items-center rounded-[3px] border border-white/10 bg-white/5 text-muted-foreground transition-colors hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {allCollapsed ? (
                  <ChevronsUpDown aria-hidden="true" className="size-4" />
                ) : (
                  <ChevronsDownUp aria-hidden="true" className="size-4" />
                )}
              </button>
            ) : null}
          </div>
        </header>

        {/* Pinned un-nest drop zone — always reachable while dragging */}
        {draggingIsNested ? (
          <div className="shrink-0 border-b border-border px-4 py-2">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (dropTarget !== "__root__") setDropTarget("__root__");
                updateAutoScroll(e.clientY);
              }}
              onDragLeave={() => {
                if (dropTarget === "__root__") setDropTarget(null);
              }}
              onDrop={(e) => void handleDropToRoot(e)}
              className={
                "flex items-center justify-center gap-1.5 rounded-[3px] border border-dashed px-3 py-2 font-mono text-xs transition-colors " +
                (dropTarget === "__root__"
                  ? "border-primary bg-primary/15 text-foreground"
                  : "border-white/20 bg-white/[0.02] text-muted-foreground")
              }
            >
              <CornerLeftUp aria-hidden="true" className="size-3.5" />
              Drop here to make top-level tag
            </div>
          </div>
        ) : null}

        {/* Hierarchical tag list */}
        <div
          ref={listRef}
          className="flex-1 overflow-y-auto overscroll-contain px-4 py-3"
        >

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

                const isDragging = draggingTag === node.fullPath;
                const isDropTarget =
                  dropTarget === node.fullPath &&
                  draggingTag !== null &&
                  canDropOn(draggingTag, node.fullPath);
                const isDraggable = !isEditing && !isDeleting && !isBusy;

                return (
                  <li
                    key={node.fullPath}
                    style={{ paddingLeft: `${Math.min(depth, 3) * 16}px` }}
                    className="rounded-[3px]"
                  >
                    <div
                      draggable={isDraggable}
                      onDragStart={(e) => {
                        if (!isDraggable) {
                          e.preventDefault();
                          return;
                        }
                        handleDragStart(e, node.fullPath);
                      }}
                      onDragEnd={resetDrag}
                      onDragOver={(e) =>
                        handleDragOverTarget(e, node.fullPath)
                      }
                      onDragLeave={(e) => {
                        if (
                          !e.currentTarget.contains(e.relatedTarget as Node) &&
                          dropTarget === node.fullPath
                        ) {
                          setDropTarget(null);
                        }
                      }}
                      onDrop={(e) => void handleDropOnTarget(e, node.fullPath)}
                      className={
                        "flex flex-col gap-2 rounded-[3px] border px-3 py-2 transition-[color,background-color,border-color,opacity] " +
                        (isDropTarget
                          ? "border-primary bg-primary/15 ring-1 ring-primary/50"
                          : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]") +
                        (isDragging ? " opacity-40" : "") +
                        (isDraggable ? " cursor-grab active:cursor-grabbing" : "")
                      }
                    >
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
                            <GripVertical
                              aria-hidden="true"
                              className="size-3.5 shrink-0 text-muted-foreground/60"
                            />
                            {hasChildren && !search.trim() ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleCollapse(node.fullPath);
                                }}
                                aria-expanded={!collapsedTags.has(node.fullPath)}
                                aria-label={
                                  collapsedTags.has(node.fullPath)
                                    ? `Expand ${node.label}`
                                    : `Collapse ${node.label}`
                                }
                                className="grid size-5 shrink-0 place-items-center rounded-[2px] text-muted-foreground transition-colors hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <ChevronRight
                                  aria-hidden="true"
                                  className={
                                    "size-3.5 transition-transform duration-150 " +
                                    (collapsedTags.has(node.fullPath)
                                      ? ""
                                      : "rotate-90")
                                  }
                                />
                              </button>
                            ) : null}
                            <span className="grid min-w-[26px] shrink-0 place-items-center rounded-[2px] bg-primary/90 px-1 py-0.5 font-mono text-[11px] tabular-nums text-primary-foreground">
                              {node.count}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate font-mono text-sm text-foreground">
                                {node.label}
                              </div>
                              {isDropTarget ? (
                                <div className="font-mono text-[10px] font-medium text-preppy-rose">
                                  Drop to nest inside {node.label}
                                </div>
                              ) : hasChildren && directCount !== node.count ? (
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
              Tip: Drag sub-tags onto a main tag to nest them, or drag back to
              the top to un-nest.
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
