"use client";

import dynamic from "next/dynamic";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useReducedMotion } from "motion/react";
import { useSearchParams } from "next/navigation";
import { BookOpen, Globe, LogOut, Plus, Search, X } from "lucide-react";
import { Input } from "@/components/motion/input";
import { Button } from "@/components/motion/button/base";
import {
  StatefulButton,
  type ButtonState,
} from "@/components/motion/button/stateful";
import { Dock, DockItem, DockSeparator } from "@/components/motion/dock";
import {
  AnimatedToastStack,
  useAnimatedToastStack,
  type ToastStatus,
} from "@/components/motion/animated-toast-stack";
import { TagBar } from "@/components/tag-bar";
import { BookmarkCard } from "@/components/bookmark-card";
import {
  deleteBookmark,
  deleteTagAction,
  renameTagAction,
  restoreBookmark,
  type ActionResult,
} from "@/app/bookmarks/actions";
import { signOut } from "@/app/auth/actions";
import { domainOf } from "@/lib/format";
import { compareNewestFirst, urlKey } from "@/lib/queries";
import { BOOKMARKS_SNAPSHOT_KEY, clearCachedPages } from "@/lib/pwa";
import {
  UNTAGGED_FILTER,
  applyLocalTagRename,
  bookmarkMatchesFilters,
  buildTagTree,
} from "@/lib/tags";
import type { Bookmark } from "@/lib/types";

const Drawer = dynamic(
  () => import("@/components/motion/drawer").then((mod) => mod.Drawer),
  { ssr: false },
);
const BookmarkForm = dynamic(
  () => import("@/components/bookmark-form").then((mod) => mod.BookmarkForm),
  { ssr: false },
);
const CommandPalette = dynamic(
  () =>
    import("@/components/motion/command-palette").then(
      (mod) => mod.CommandPalette,
    ),
  { ssr: false },
);
const MorphingModal = dynamic(
  () =>
    import("@/components/motion/morphing-modal").then(
      (mod) => mod.MorphingModal,
    ),
  { ssr: false },
);
const TagManagerModal = dynamic(
  () =>
    import("@/components/tag-manager-modal").then(
      (mod) => mod.TagManagerModal,
    ),
  { ssr: false },
);

type HomeClientProps = {
  initialBookmarks: Bookmark[];
  existingTags: string[];
};

type ModalState =
  | { mode: "add"; prefill?: { url?: string; title?: string } }
  | { mode: "edit"; bookmark: Bookmark }
  | { mode: "delete"; bookmark: Bookmark }
  | null;

const URL_EXTRACT_RE = /https?:\/\/\S+/i;

function parseTagsParam(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}

function extractSharedUrl(
  shareUrl: string | null,
  shareText: string | null,
): string | undefined {
  if (shareUrl && URL_EXTRACT_RE.test(shareUrl)) {
    return shareUrl.match(URL_EXTRACT_RE)?.[0];
  }
  if (shareText && URL_EXTRACT_RE.test(shareText)) {
    return shareText.match(URL_EXTRACT_RE)?.[0];
  }
  return undefined;
}

export function HomeClient({
  initialBookmarks,
  existingTags: _unusedExistingTags,
}: HomeClientProps) {
  void _unusedExistingTags;
  const searchParams = useSearchParams();
  const { toasts, showToast, dismissToast } = useAnimatedToastStack();
  const reduceMotion = useReducedMotion() ?? false;

  const pushToast = useCallback(
    (title: string, description?: string, status?: ToastStatus) =>
      showToast({ title, description, status }),
    [showToast],
  );

  const [bookmarks, setBookmarks] = useState<Bookmark[]>(initialBookmarks);
  const [searchQuery, setSearchQuery] = useState(
    () => searchParams.get("q") ?? "",
  );
  const [activeTags, setActiveTags] = useState<string[]>(() =>
    parseTagsParam(searchParams.get("tag")),
  );
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteLoaded, setPaletteLoaded] = useState(false);
  const [tagManagerOpen, setTagManagerOpen] = useState(false);
  const [modal, setModal] = useState<ModalState>(() => {
    const shareUrl = searchParams.get("share_url");
    const shareText = searchParams.get("share_text");
    const shareTitle = searchParams.get("share_title");
    if (!shareUrl && !shareText && !shareTitle) return null;
    return {
      mode: "add",
      prefill: {
        url: extractSharedUrl(shareUrl, shareText),
        title: shareTitle?.trim() || undefined,
      },
    };
  });
  const [deleteState, setDeleteState] = useState<ButtonState>("idle");
  const restoringIds = useRef(new Set<string>());
  const shareHandledRef = useRef(false);
  const bookmarksRef = useRef(bookmarks);

  useEffect(() => {
    bookmarksRef.current = bookmarks;
  }, [bookmarks]);

  // Keep a lightweight snapshot in localStorage for instant reference.
  useEffect(() => {
    try {
      localStorage.setItem(BOOKMARKS_SNAPSHOT_KEY, JSON.stringify(bookmarks));
    } catch {
      // Ignore quota / privacy mode failures.
    }
  }, [bookmarks]);

  // Handle Android PWA Share Target params once on mount.
  useEffect(() => {
    if (shareHandledRef.current) return;
    const shareUrl = searchParams.get("share_url");
    const shareText = searchParams.get("share_text");
    const shareTitle = searchParams.get("share_title");
    if (!shareUrl && !shareText && !shareTitle) return;

    shareHandledRef.current = true;

    // Strip share_* params from the URL bar so refreshes don't re-open the drawer.
    const nextParams = new URLSearchParams(window.location.search);
    nextParams.delete("share_url");
    nextParams.delete("share_text");
    nextParams.delete("share_title");
    const qs = nextParams.toString();
    window.history.replaceState(
      null,
      "",
      qs ? `/?${qs}` : window.location.pathname,
    );
  }, [searchParams]);

  // Debounce URL sync so typing doesn't spam history.replaceState.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams();
      const query = searchQuery.trim();
      if (query) params.set("q", query);
      if (activeTags.length > 0) params.set("tag", activeTags.join(","));
      const queryString = params.toString();
      window.history.replaceState(
        null,
        "",
        queryString ? `/?${queryString}` : window.location.pathname,
      );
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery, activeTags]);

  // Global shortcuts: ⌘N / Ctrl+N to add, ⌘K / Ctrl+K to open palette (lazy-loads on demand).
  const uiStateRef = useRef({ modal, paletteOpen, tagManagerOpen });
  useEffect(() => {
    uiStateRef.current = { modal, paletteOpen, tagManagerOpen };
  }, [modal, paletteOpen, tagManagerOpen]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      if (key === "n") {
        event.preventDefault();
        const { modal: m, paletteOpen: p, tagManagerOpen: t } =
          uiStateRef.current;
        if (!m && !p && !t) setModal({ mode: "add" });
      } else if (key === "k") {
        event.preventDefault();
        setPaletteLoaded(true);
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const tagTree = useMemo(() => buildTagTree(bookmarks), [bookmarks]);

  // Precomputed O(1) duplicate-URL index and lowercase search index.
  const urlIndex = useMemo(() => {
    const map = new Map<string, Bookmark>();
    for (const bookmark of bookmarks) {
      const key = urlKey(bookmark.url);
      if (key && !map.has(key)) map.set(key, bookmark);
    }
    return map;
  }, [bookmarks]);

  const searchIndex = useMemo(() => {
    const map = new Map<string, string>();
    for (const bookmark of bookmarks) {
      map.set(
        bookmark.id,
        `${bookmark.title}\n${bookmark.url}\n${bookmark.description ?? ""}\n${bookmark.tags.join(" ")}`.toLocaleLowerCase(),
      );
    }
    return map;
  }, [bookmarks]);

  const deferredQuery = useDeferredValue(searchQuery);
  const normalizedQuery = deferredQuery.trim().toLocaleLowerCase();

  const filtered = useMemo(() => {
    return bookmarks.filter((bookmark) => {
      if (!bookmarkMatchesFilters(bookmark, activeTags)) return false;
      if (!normalizedQuery) return true;
      const hay = searchIndex.get(bookmark.id);
      return hay ? hay.includes(normalizedQuery) : false;
    });
  }, [bookmarks, activeTags, normalizedQuery, searchIndex]);

  const hasFilters = Boolean(searchQuery.trim() || activeTags.length > 0);

  const handleToggleTag = useCallback(
    (tag: string | null, additive = false) => {
      if (!tag) {
        setActiveTags([]);
        return;
      }
      setActiveTags((current) => {
        if (tag === UNTAGGED_FILTER) {
          return current.includes(UNTAGGED_FILTER) ? [] : [UNTAGGED_FILTER];
        }
        if (additive) {
          const withoutUntagged = current.filter((t) => t !== UNTAGGED_FILTER);
          if (withoutUntagged.includes(tag)) {
            return withoutUntagged.filter((t) => t !== tag);
          }
          return [...withoutUntagged, tag];
        }
        // Single-select toggle: clicking the only active tag clears it.
        if (current.length === 1 && current[0] === tag) return [];
        return [tag];
      });
    },
    [],
  );

  const clearFilters = useCallback(() => {
    setSearchQuery("");
    setActiveTags([]);
  }, []);

  const handleEdit = useCallback((bookmark: Bookmark) => {
    setModal({ mode: "edit", bookmark });
  }, []);

  const handleDeleteRequest = useCallback((bookmark: Bookmark) => {
    setModal({ mode: "delete", bookmark });
  }, []);

  const handleCloseModal = useCallback(() => {
    setModal(null);
    setDeleteState("idle");
  }, []);

  const handleOptimisticSave = useCallback(
    (
      optimisticBookmark: Bookmark,
      isEdit: boolean,
      pending: Promise<ActionResult>,
    ) => {
      const previous = isEdit
        ? bookmarksRef.current.find((b) => b.id === optimisticBookmark.id)
        : undefined;

      if (isEdit) {
        setBookmarks((current) =>
          current.map((b) =>
            b.id === optimisticBookmark.id ? optimisticBookmark : b,
          ),
        );
      } else {
        setBookmarks((current) => [optimisticBookmark, ...current]);
      }

      void pending.then((result) => {
        if (result.ok) {
          const authoritative = result.bookmark;
          if (authoritative) {
            setBookmarks((current) =>
              current.map((b) =>
                b.id === optimisticBookmark.id ? authoritative : b,
              ),
            );
          } else if (!isEdit && result.id) {
            setBookmarks((current) =>
              current.map((b) =>
                b.id === optimisticBookmark.id ? { ...b, id: result.id! } : b,
              ),
            );
          }
          pushToast(
            isEdit ? "Bookmark updated" : "Bookmark saved",
            optimisticBookmark.title || optimisticBookmark.url,
            "success",
          );
        } else {
          // Roll back on server failure.
          if (isEdit && previous) {
            setBookmarks((current) =>
              current.map((b) => (b.id === previous.id ? previous : b)),
            );
          } else if (!isEdit) {
            setBookmarks((current) =>
              current.filter((b) => b.id !== optimisticBookmark.id),
            );
          }
          pushToast("Couldn't save bookmark", result.error, "error");
        }
      });
    },
    [pushToast],
  );

  const undoDelete = useCallback(
    async (deleted: Bookmark) => {
      if (restoringIds.current.has(deleted.id)) return;
      restoringIds.current.add(deleted.id);
      // Optimistically restore immediately.
      setBookmarks((current) =>
        [...current, deleted].sort(compareNewestFirst),
      );
      const result = await restoreBookmark(deleted);
      restoringIds.current.delete(deleted.id);
      if (result.ok) {
        showToast({
          title: "Bookmark restored",
          description: deleted.title,
          status: "success",
        });
      } else {
        setBookmarks((current) => current.filter((b) => b.id !== deleted.id));
        showToast({
          title: "Couldn't restore bookmark",
          description: result.error,
          status: "error",
        });
      }
    },
    [showToast],
  );

  const handleDelete = useCallback(() => {
    if (!modal || modal.mode !== "delete") return;
    const deleted = modal.bookmark;

    // Close modal and remove bookmark immediately (true optimistic delete).
    setModal(null);
    setDeleteState("idle");
    setBookmarks((current) => current.filter((b) => b.id !== deleted.id));

    showToast({
      title: "Bookmark deleted",
      description: deleted.title,
      status: "success",
      action: {
        label: "Undo",
        onClick: (toast) => {
          dismissToast(toast.id);
          void undoDelete(deleted);
        },
      },
    });

    void deleteBookmark(deleted.id).then((result) => {
      if (!result.ok) {
        setBookmarks((current) =>
          [...current, deleted].sort(compareNewestFirst),
        );
        showToast({
          title: "Couldn't delete bookmark",
          description: result.error,
          status: "error",
        });
      }
    });
  }, [modal, showToast, dismissToast, undoDelete]);

  const handleRenameTag = useCallback(
    async (oldTag: string, newTag: string, includeChildren: boolean) => {
      const snapshot = bookmarksRef.current;
      const prevActiveTags = activeTags;

      setBookmarks((current) =>
        applyLocalTagRename(current, oldTag, newTag, includeChildren),
      );
      setActiveTags((current) =>
        current.map((t) => {
          if (t === oldTag) return newTag;
          if (includeChildren && t.startsWith(`${oldTag}/`)) {
            return `${newTag}/${t.slice(oldTag.length + 1)}`;
          }
          return t;
        }),
      );

      const result = await renameTagAction(oldTag, newTag, includeChildren);
      if (result.ok) {
        pushToast(
          "Tag updated",
          `${oldTag} → ${newTag} (${result.updatedCount ?? 0} updated)`,
          "success",
        );
      } else {
        setBookmarks(snapshot);
        setActiveTags(prevActiveTags);
        pushToast("Couldn't rename tag", result.error, "error");
      }
    },
    [activeTags, pushToast],
  );

  const handleDeleteTag = useCallback(
    async (tag: string, includeChildren: boolean) => {
      const snapshot = bookmarksRef.current;
      const prevActiveTags = activeTags;

      setBookmarks((current) =>
        applyLocalTagRename(current, tag, null, includeChildren),
      );
      setActiveTags((current) =>
        current.filter(
          (t) =>
            t !== tag && !(includeChildren && t.startsWith(`${tag}/`)),
        ),
      );

      const result = await deleteTagAction(tag, includeChildren);
      if (result.ok) {
        pushToast(
          "Tag removed",
          `${tag} (${result.updatedCount ?? 0} updated)`,
          "success",
        );
      } else {
        setBookmarks(snapshot);
        setActiveTags(prevActiveTags);
        pushToast("Couldn't remove tag", result.error, "error");
      }
    },
    [activeTags, pushToast],
  );

  const openPalette = useCallback(() => {
    setPaletteLoaded(true);
    setPaletteOpen(true);
  }, []);

  const paletteItems = useMemo(() => {
    if (!paletteLoaded) return [];
    return bookmarks.map((bookmark) => ({
      id: bookmark.id,
      label: bookmark.title || bookmark.url,
      group: domainOf(bookmark.url),
      hint: bookmark.url,
      keywords: [
        bookmark.url,
        ...(bookmark.description ? [bookmark.description] : []),
        ...bookmark.tags,
      ],
      icon: Globe,
      onSelect: () =>
        window.open(bookmark.url, "_blank", "noopener,noreferrer"),
    }));
  }, [bookmarks, paletteLoaded]);

  return (
    <div className="page-shell flex w-full flex-col bg-background">
      <header className="relative z-10 px-5 pt-5 pb-3 md:px-8">
        <div className="grid grid-cols-2 items-center gap-x-3 gap-y-3 md:grid-cols-[1fr_minmax(12rem,28rem)_1fr]">
          <span className="select-none col-span-2 justify-self-center font-display text-4xl leading-none tracking-tight text-white inline-block [translate-y_1px] md:col-span-1 md:justify-self-start md:text-5xl">
            Potaro
          </span>

          <div className="col-span-2 min-w-0 md:col-span-1 md:col-start-2 md:row-start-1">
            <Input
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search title, URL, description, tags…"
              aria-label="Search bookmarks"
              leftIcon={<Search />}
              classNames={{
                field: "",
                input: "pr-[4.5rem] font-mono text-base",
                rightIcon:
                  "pr-1.5 [&_button]:size-auto [&_button]:h-11 [&_button]:min-w-11 [&_button]:px-2",
              }}
              rightIcon={
                searchQuery ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery("")}
                  >
                    <X className="size-4" />
                  </button>
                ) : undefined
              }
            />
          </div>

          <div className="hidden row-start-1 items-center justify-self-end gap-1.5 md:col-start-3 md:flex">
            <Button
              type="button"
              size="sm"
              onClick={() => setModal({ mode: "add" })}
              className="font-mono active:scale-[0.96]"
            >
              <Plus className="size-4" />
              Add
              <kbd className="hidden rounded-sm border border-white/15 bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-medium leading-[133%] text-white md:inline-block">
                ⌘N
              </kbd>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Sign out"
              onClick={() => {
                clearCachedPages();
                void signOut();
              }}
            >
              <LogOut className="size-4" />
            </Button>
          </div>
        </div>
        {/* Dashed rule separating the two top sections */}
        <div
          aria-hidden="true"
          className="rule-dashed pointer-events-none absolute inset-x-0 bottom-0"
        />
      </header>

      {tagTree.roots.length > 0 || tagTree.untaggedCount > 0 ? (
        <TagBar
          roots={tagTree.roots}
          nodeMap={tagTree.nodeMap}
          untaggedCount={tagTree.untaggedCount}
          activeTags={activeTags}
          showClear={hasFilters}
          onToggleTag={handleToggleTag}
          onClear={clearFilters}
          onOpenManager={() => setTagManagerOpen(true)}
        />
      ) : null}

      <main className="library-canvas flex w-full flex-1 flex-col bg-[#1a1619] px-5 pb-28 pt-4 md:px-8 md:pb-4">
        {filtered.length === 0 ? (
          <div className="flex min-h-72 flex-1 flex-col items-center justify-center gap-2 text-center">
            <BookOpen className="size-9 text-primary" aria-hidden="true" />
            {bookmarks.length === 0 ? (
              <>
                <p className="text-base font-semibold text-foreground">
                  No bookmarks yet
                </p>
                <p className="font-mono text-sm text-muted-foreground">
                  Press ⌘K or hit Add to save your first link.
                </p>
                <Button
                  className="mt-3 font-mono"
                  onClick={() => setModal({ mode: "add" })}
                >
                  <Plus className="size-4" />
                  Add bookmark
                </Button>
              </>
            ) : (
              <>
                <p className="text-base font-semibold text-foreground">
                  Nothing matches
                </p>
                <p className="font-mono text-sm text-muted-foreground">
                  Try another search or clear the filters.
                </p>
                <Button
                  variant="outline"
                  className="mt-3 font-mono"
                  onClick={clearFilters}
                >
                  Clear filters
                </Button>
              </>
            )}
          </div>
        ) : (
          <div className="grid w-full grid-cols-1 gap-2 md:grid-cols-2 lg:grid-cols-3">
            {filtered.map((bookmark) => (
              <BookmarkCard
                key={bookmark.id}
                bookmark={bookmark}
                onEdit={handleEdit}
                onDelete={handleDeleteRequest}
                onTagClick={handleToggleTag}
                onToast={pushToast}
                reduceMotion={reduceMotion}
              />
            ))}
          </div>
        )}
      </main>

      {/* ⌘K palette — loaded on first open */}
      {paletteLoaded ? (
        <CommandPalette
          items={paletteItems}
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          placeholder="Search your bookmarks…"
          emptyMessage="No bookmarks match that search."
        />
      ) : null}

      {/* Add / edit drawer — mounted on demand */}
      {modal !== null && modal.mode !== "delete" ? (
        <Drawer
          open
          onOpenChange={(open) => {
            if (!open) handleCloseModal();
          }}
          ariaLabel="Add or edit bookmark"
        >
          {modal.mode === "add" ? (
            <BookmarkForm
              mode="add"
              prefill={modal.prefill}
              urlIndex={urlIndex}
              existingTags={tagTree.allTags}
              onClose={handleCloseModal}
              onOptimisticSave={handleOptimisticSave}
              onRequestEdit={handleEdit}
              onToast={pushToast}
            />
          ) : (
            <BookmarkForm
              mode="edit"
              initial={modal.bookmark}
              urlIndex={urlIndex}
              existingTags={tagTree.allTags}
              onClose={handleCloseModal}
              onOptimisticSave={handleOptimisticSave}
              onRequestEdit={handleEdit}
              onToast={pushToast}
            />
          )}
        </Drawer>
      ) : null}

      {/* Tag manager drawer — mounted on demand */}
      {tagManagerOpen ? (
        <TagManagerModal
          open={tagManagerOpen}
          onOpenChange={setTagManagerOpen}
          roots={tagTree.roots}
          flatCounts={tagTree.flatCounts}
          allTags={tagTree.allTags}
          onRenameTag={handleRenameTag}
          onDeleteTag={handleDeleteTag}
        />
      ) : null}

      {/* Delete confirmation modal — mounted on demand */}
      {modal?.mode === "delete" ? (
        <MorphingModal
          viewId="delete"
          onClose={handleCloseModal}
          placement="bottom"
        >
          <div className="flex flex-col gap-4">
            <div>
              <h2 className="font-mono text-lg font-semibold leading-tight text-foreground">
                Delete bookmark?
              </h2>
              <p className="mt-1 font-mono text-sm leading-6 text-muted-foreground">
                “{modal.bookmark.title || modal.bookmark.url}” will be removed.
                You can undo for a few seconds afterwards.
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="flex-1 font-mono"
                onClick={handleCloseModal}
                disabled={deleteState === "loading"}
              >
                Cancel
              </Button>
              <StatefulButton
                className="flex-1 font-mono"
                state={deleteState}
                loadingText="Deleting…"
                successText="Deleted"
                errorText="Retry"
                onClick={handleDelete}
              >
                Delete
              </StatefulButton>
            </div>
          </div>
        </MorphingModal>
      ) : null}

      {/* Mobile action dock — Add / Search / Sign out. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[env(safe-area-inset-bottom)] md:hidden">
        <Dock className="pointer-events-auto mb-4 border-0 bg-card/45 shadow-[0_0_0_1px_oklch(1_0_0_/_0.1),0_8px_32px_-8px_oklch(0_0_0_/_0.55),inset_0_1px_0_0_oklch(1_0_0_/_0.06)] backdrop-blur-2xl backdrop-saturate-150">
          <DockItem
            aria-label="Add bookmark"
            onClick={() => setModal({ mode: "add" })}
          >
            <Plus className="size-5" />
          </DockItem>
          <DockItem aria-label="Search bookmarks" onClick={openPalette}>
            <Search className="size-5" />
          </DockItem>
          <DockSeparator />
          <DockItem
            aria-label="Sign out"
            onClick={() => {
              clearCachedPages();
              void signOut();
            }}
          >
            <LogOut className="size-5" />
          </DockItem>
        </Dock>
      </div>

      <AnimatedToastStack
        toasts={toasts}
        onDismiss={dismissToast}
        position="bottom-right"
        fixed
        className="bottom-[calc(6rem_+_env(safe-area-inset-bottom))] md:bottom-6"
      />
    </div>
  );
}
