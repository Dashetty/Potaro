"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link2, RefreshCw } from "lucide-react";
import { m } from "motion/react";
import { Input } from "@/components/motion/input";
import {
  StatefulButton,
  type ButtonState,
} from "@/components/motion/button/stateful";
import { Button } from "@/components/motion/button/base";
import { Loader } from "@/components/motion/loader";
import { InlineTagInput } from "@/components/inline-tag-input";
import {
  addBookmark,
  updateBookmark,
  type ActionResult,
} from "@/app/bookmarks/actions";
import { normalizeUrl, urlKey } from "@/lib/queries";
import { useTouchCapable } from "@/lib/hooks/use-touch-capable";
import { useEntrance } from "@/lib/hooks/use-entrance";
import type { Bookmark } from "@/lib/types";
import type { ToastStatus } from "@/components/motion/animated-toast-stack";

type BookmarkFormProps = {
  mode: "add" | "edit";
  initial?: Bookmark;
  /** Optional prefill values (e.g. Android PWA Share Target). */
  prefill?: { url?: string; title?: string };
  /** O(1) lookup index of normalized URL key -> Bookmark for duplicate warnings. */
  urlIndex: Map<string, Bookmark>;
  existingTags: string[];
  onClose: () => void;
  /** True optimistic save callback: updates UI immediately and tracks the server action. */
  onOptimisticSave?: (
    bookmark: Bookmark,
    isEdit: boolean,
    pending: Promise<ActionResult>,
  ) => void;
  /** Optional legacy callback retained for compatibility. */
  onSaved?: (bookmark: Bookmark) => void;
  /** Switch the drawer to edit another bookmark (duplicate hint). */
  onRequestEdit: (bookmark: Bookmark) => void;
  onToast: (title: string, description?: string, status?: ToastStatus) => void;
};

export function BookmarkForm({
  mode,
  initial,
  prefill,
  urlIndex,
  existingTags,
  onClose,
  onOptimisticSave,
  onSaved,
  onRequestEdit,
  onToast,
}: BookmarkFormProps) {
  const [url, setUrl] = useState(initial?.url ?? prefill?.url ?? "");
  const [title, setTitle] = useState(initial?.title ?? prefill?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [faviconUrl, setFaviconUrl] = useState(initial?.favicon_url ?? "");
  const [tags, setTags] = useState<string[]>(initial?.tags ?? []);
  const [urlError, setUrlError] = useState<string | undefined>();
  const [metaLoading, setMetaLoading] = useState(false);
  const [saveState, setSaveState] = useState<ButtonState>("idle");
  const fetchedForUrl = useRef<string | null>(null);
  const prefillFetched = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const canTouch = useTouchCapable();

  // Focus the URL field on open, but on touch wait out the drawer's 400ms
  // entrance — focusing mid-slide makes the keyboard resize the visual
  // viewport and stutter the panel.
  useEffect(() => {
    const timer = setTimeout(
      () => urlInputRef.current?.focus(),
      canTouch ? 450 : 0,
    );
    return () => clearTimeout(timer);
  }, [canTouch]);

  const entrance = useEntrance();

  // O(1) duplicate check via urlIndex (ignoring the bookmark being edited).
  const duplicate = useMemo(() => {
    const key = urlKey(url);
    if (!key) return undefined;
    const match = urlIndex.get(key);
    return match && match.id !== initial?.id ? match : undefined;
  }, [urlIndex, url, initial?.id]);

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    [],
  );

  const fetchMeta = useCallback(
    async (rawUrl: string) => {
      const candidate = rawUrl.trim();
      if (!candidate || fetchedForUrl.current === candidate) return;
      fetchedForUrl.current = candidate;
      setMetaLoading(true);
      try {
        const response = await fetch(
          `/api/meta?url=${encodeURIComponent(candidate)}`,
        );
        const data = await response.json();
        setTitle((current) => current || (data.title ?? ""));
        setDescription((current) => current || (data.description ?? ""));
        if (data.faviconUrl) setFaviconUrl(data.faviconUrl);
        if (!data.title) {
          onToast(
            "Couldn't fetch page details",
            "Enter a title manually, then save.",
            "info",
          );
        }
      } catch {
        onToast(
          "Couldn't fetch page details",
          "Enter a title manually, then save.",
          "info",
        );
      } finally {
        setMetaLoading(false);
      }
    },
    [onToast],
  );

  // Auto-fetch metadata once when opened via Android PWA Share Target prefill.
  useEffect(() => {
    if (mode !== "add" || !prefill?.url || prefillFetched.current) return;
    prefillFetched.current = true;
    void fetchMeta(prefill.url);
  }, [mode, prefill?.url, fetchMeta]);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!url.trim()) {
      setUrlError("A URL is required.");
      return;
    }
    setUrlError(undefined);
    if (duplicate) return;

    const now = new Date().toISOString();
    const isEdit = mode === "edit" && Boolean(initial);
    const normalized = normalizeUrl(url);
    const optimisticBookmark: Bookmark =
      isEdit && initial
        ? {
            ...initial,
            url: normalized,
            title: title.trim(),
            description: description?.trim() || null,
            favicon_url: faviconUrl || null,
            tags,
            updated_at: now,
          }
        : {
            id: crypto.randomUUID(),
            url: normalized,
            title: title.trim(),
            description: description?.trim() || null,
            favicon_url: faviconUrl || null,
            tags,
            created_at: now,
            updated_at: now,
          };

    const pending =
      isEdit && initial
        ? updateBookmark(initial.id, {
            url,
            title,
            description,
            favicon_url: faviconUrl || null,
            tags,
          })
        : addBookmark({
            url,
            title,
            description,
            favicon_url: faviconUrl || null,
            tags,
          });

    if (onOptimisticSave) {
      onOptimisticSave(optimisticBookmark, isEdit, pending);
      onClose();
      return;
    }

    // Legacy fallback if caller only supplies onSaved
    setSaveState("loading");
    const result = await pending;
    if (result.ok) {
      setSaveState("success");
      const savedBookmark: Bookmark = isEdit
        ? optimisticBookmark
        : { ...optimisticBookmark, id: result.id ?? optimisticBookmark.id };
      onSaved?.(savedBookmark);
      onToast(
        isEdit ? "Bookmark updated" : "Bookmark saved",
        title || url,
        "success",
      );
      onClose();
    } else {
      setSaveState("error");
      onToast("Couldn't save bookmark", result.error, "error");
      closeTimer.current = setTimeout(() => setSaveState("idle"), 2200);
    }
  };

  return (
    <form onSubmit={handleSave} className="flex h-full flex-col">
      {/* Drawer header — fixed at the top */}
      <m.header
        {...entrance(0)}
        className="shrink-0 border-b border-border px-5 pb-4 pt-5"
      >
        <h2 className="font-mono text-[20px] leading-[140%] font-semibold tracking-[-0.5px] text-foreground">
          {mode === "edit" ? "Edit bookmark" : "Add bookmark"}
        </h2>
        <p className="mt-1 font-mono text-sm leading-[142.857%] text-muted-foreground">
          Paste a URL and we&apos;ll pull the details.
        </p>
      </m.header>

      {/* Scrollable fields between header and footer */}
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 py-4">
        <m.div {...entrance(0.03)}>
          <Input
            label="URL"
            type="url"
            value={url}
            onChange={(value) => {
              setUrl(value);
              if (urlError) setUrlError(undefined);
              if (mode === "add") fetchedForUrl.current = null;
            }}
            onPaste={(event) => {
              const pasted = event.clipboardData.getData("text");
              if (pasted && mode === "add") {
                fetchedForUrl.current = null;
                void fetchMeta(pasted);
              }
            }}
            onBlur={() => mode === "add" && void fetchMeta(url)}
            placeholder="https://example.com/article"
            autoComplete="off"
            required
            error={urlError}
            leftIcon={<Link2 />}
            ref={urlInputRef}
            rightIcon={
              metaLoading ? (
                <Loader
                  variant="spinner"
                  size={16}
                  label="Fetching page details"
                  className="pointer-events-none text-primary"
                />
              ) : undefined
            }
            classNames={{
              label: "font-mono",
              // Always reserve the right gutter so the fetch spinner (and the
              // text) never jump when it appears/disappears.
              input: "pr-12 font-mono font-light leading-5",
              rightIcon: "pr-2",
            }}
          />
          {duplicate ? (
            <p className="px-1 font-mono text-xs leading-5 text-muted-foreground">
              Already saved{duplicate.title ? ` as “${duplicate.title}”` : ""}{" "}
              —{" "}
              <button
                type="button"
                onClick={() => onRequestEdit(duplicate)}
                className="font-bold text-preppy-rose underline-offset-2 hover:underline"
              >
                edit it
              </button>
            </p>
          ) : null}
        </m.div>

        <m.div {...entrance(0.03)} className="self-end -mt-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void fetchMeta(url)}
            className="font-mono"
          >
            <RefreshCw className="size-3.5" />
            Fetch details
          </Button>
        </m.div>

        <m.div {...entrance(0.06)}>
          <Input
            label="Title"
            value={title}
            onChange={setTitle}
            placeholder="Page title"
            classNames={{
              label: "font-mono",
              input: "font-mono font-light leading-5",
            }}
          />
        </m.div>
        <m.div {...entrance(0.09)}>
          <Input
            label="Description"
            value={description}
            onChange={setDescription}
            placeholder="A short note"
            classNames={{
              label: "font-mono",
              input: "font-mono font-light leading-5",
            }}
          />
        </m.div>

        <m.div {...entrance(0.12)} className="flex flex-col gap-1.5">
          <span className="px-1 font-mono text-sm font-medium text-foreground">
            Tags
          </span>
          <InlineTagInput
            value={tags}
            onChange={setTags}
            options={existingTags}
          />
        </m.div>
      </div>

      {/* Sticky footer with Cancel + Save */}
      <m.footer
        {...entrance(0.15)}
        className="shrink-0 border-t border-border px-5 py-4"
      >
        <div className="flex gap-2">
          <StatefulButton
            type="submit"
            className="flex-1 font-mono"
            state={saveState}
            loadingText="Saving…"
            successText="Saved"
            errorText="Try again"
          >
            {mode === "edit" ? "Save changes" : "Save bookmark"}
          </StatefulButton>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={saveState === "loading"}
            className="font-mono"
          >
            Cancel
          </Button>
        </div>
      </m.footer>
    </form>
  );
}
