"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { ChevronRight, Plus, Tags, X } from "lucide-react";
import {
  TAG_DELIMITER,
  UNTAGGED_FILTER,
  getTagRoot,
  splitTag,
  type TagNode,
} from "@/lib/tags";

type TagBarProps = {
  roots: TagNode[];
  nodeMap: Map<string, TagNode>;
  untaggedCount: number;
  activeTags: string[];
  showClear: boolean;
  onToggleTag: (tag: string, additive: boolean) => void;
  onClear: () => void;
  onOpenManager: () => void;
};

/** Width of the gradient fade on a scrollable edge. */
const EDGE_FADE_PX = 20;

function ScrollRail({
  depsKey,
  ariaLabel,
  className,
  children,
}: {
  depsKey: string;
  ariaLabel: string;
  className: string;
  children: ReactNode;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const measure = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 1);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);

  useEffect(measure, [depsKey, measure]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  const fade = (canScroll: boolean) => (canScroll ? `${EDGE_FADE_PX}px` : "0");
  const gradient = `linear-gradient(to right, transparent, black ${fade(canLeft)}, black calc(100% - ${fade(canRight)}), transparent)`;
  const maskStyle: CSSProperties | undefined =
    canLeft || canRight
      ? { maskImage: gradient, WebkitMaskImage: gradient }
      : undefined;

  return (
    <div
      ref={scrollerRef}
      role="group"
      aria-label={ariaLabel}
      onScroll={measure}
      style={maskStyle}
      className={className}
    >
      {children}
    </div>
  );
}

function renderTagPath(tag: string) {
  if (tag === UNTAGGED_FILTER) return <span>Untagged</span>;
  const parts = splitTag(tag);
  if (parts.length <= 1) return <span>{tag}</span>;
  const leaf = parts[parts.length - 1];
  const parents = parts.slice(0, -1).join(` ${TAG_DELIMITER} `);
  return (
    <span>
      <span className="font-normal text-muted-foreground">
        {parents} {TAG_DELIMITER}{" "}
      </span>
      <span className="font-semibold text-foreground">{leaf}</span>
    </span>
  );
}

/**
 * The Tag Bar — the hierarchical tag filter strip under the header.
 * Row 1 shows root tags (rolled-up counts), Untagged (when non-empty),
 * multi-filter toggle (`+`), Manage tags button, and Clear.
 * Row 2 appears contextually when an active tag belongs to a root with children.
 * Phones use single-line horizontal rails with dynamic edge fades (ADR-0003).
 */
export function TagBar({
  roots,
  nodeMap,
  untaggedCount,
  activeTags,
  showClear,
  onToggleTag,
  onClear,
  onOpenManager,
}: TagBarProps) {
  const [multiMode, setMultiMode] = useState(false);
  const itemRefs = useRef(new Map<string, HTMLButtonElement>());
  const subItemRefs = useRef(new Map<string, HTMLButtonElement>());

  const activeSet = useMemo(() => new Set(activeTags), [activeTags]);

  // Determine active root (most recently selected tag's root, ignoring UNTAGGED_FILTER)
  const activeRootNode = useMemo(() => {
    for (let i = activeTags.length - 1; i >= 0; i--) {
      const tag = activeTags[i];
      if (tag === UNTAGGED_FILTER) continue;
      const rootName = getTagRoot(tag);
      const node = nodeMap.get(rootName);
      if (node && node.children.length > 0) {
        return node;
      }
    }
    return null;
  }, [activeTags, nodeMap]);

  // Determine active depth-2 child with depth-3 grandchildren (if any)
  const activeDepth2Node = useMemo(() => {
    if (!activeRootNode) return null;
    for (let i = activeTags.length - 1; i >= 0; i--) {
      const tag = activeTags[i];
      if (tag === UNTAGGED_FILTER) continue;
      const matchingChild = activeRootNode.children.find(
        (child) =>
          (tag === child.fullPath ||
            tag.startsWith(child.fullPath + TAG_DELIMITER)) &&
          child.children.length > 0,
      );
      if (matchingChild) return matchingChild;
    }
    return null;
  }, [activeRootNode, activeTags]);

  const row1Deps = `${roots.length}-${untaggedCount}-${showClear}-${activeTags.length}`;
  const row2Deps = activeRootNode?.fullPath ?? "";
  const row3Deps = activeDepth2Node?.fullPath ?? "";

  // Keep the most recently activated root/sub-tag scrolled into view on mobile
  const lastActiveTag = useMemo(() => {
    for (let i = activeTags.length - 1; i >= 0; i--) {
      return activeTags[i];
    }
    return null;
  }, [activeTags]);

  useEffect(() => {
    if (!lastActiveTag) return;
    const rootKey =
      lastActiveTag === UNTAGGED_FILTER
        ? UNTAGGED_FILTER
        : getTagRoot(lastActiveTag);
    itemRefs.current.get(rootKey)?.scrollIntoView({
      behavior: "smooth",
      inline: "nearest",
      block: "nearest",
    });
    subItemRefs.current.get(lastActiveTag)?.scrollIntoView({
      behavior: "smooth",
      inline: "nearest",
      block: "nearest",
    });
  }, [lastActiveTag]);

  const isRootHighlighted = (root: TagNode) =>
    activeSet.has(root.fullPath) ||
    activeTags.some((t) => t.startsWith(root.fullPath + TAG_DELIMITER));

  const isChildHighlighted = (child: TagNode) =>
    activeSet.has(child.fullPath) ||
    activeTags.some((t) => t.startsWith(child.fullPath + TAG_DELIMITER));

  const chipClass = (selected: boolean) =>
    "relative flex h-7 max-w-full shrink-0 items-stretch rounded-[3px] border font-mono outline-none transition-[color,background-color,border-color,scale] duration-150 ease-out before:absolute before:inset-x-0 before:-inset-y-2 before:content-[''] active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-ring " +
    (selected
      ? "border-primary bg-primary"
      : "border-white/10 bg-white/5 hover:bg-white/10");

  const badgeClass = (selected: boolean) =>
    "grid min-w-[25px] shrink-0 place-items-center rounded-l-xs rounded-br-md px-1 text-xs tabular-nums " +
    (selected
      ? "bg-black-cherry/40 text-primary-foreground"
      : "bg-primary text-primary-foreground");

  const isAdditive = (e: React.MouseEvent<HTMLButtonElement>) =>
    multiMode || e.shiftKey || e.metaKey || e.ctrlKey;

  return (
    <div className="border-b-2 border-pink-horror/50">
      {/* Row 1: Root tags + Untagged + Multi-filter toggle + Manage + Clear */}
      <ScrollRail
        depsKey={row1Deps}
        ariaLabel="Filter by tag"
        className="flex flex-nowrap items-center justify-start gap-1.5 overflow-x-auto overscroll-x-contain px-5 py-2.5 scrollbar-none md:flex-wrap md:justify-center md:overflow-visible md:px-8"
      >
        {roots.map((node) => {
          const selected = isRootHighlighted(node);
          const hasChildren = node.children.length > 0;
          return (
            <button
              key={node.fullPath}
              type="button"
              ref={(el) => {
                if (el) itemRefs.current.set(node.fullPath, el);
                else itemRefs.current.delete(node.fullPath);
              }}
              onClick={(e) => onToggleTag(node.fullPath, isAdditive(e))}
              aria-pressed={selected}
              className={chipClass(selected)}
            >
              <span className={badgeClass(selected)}>{node.count}</span>
              <span
                className={
                  "flex min-w-0 items-center gap-1 px-2.5 text-sm " +
                  (selected ? "text-primary-foreground" : "text-foreground")
                }
              >
                <span className="truncate">{node.label}</span>
                {hasChildren ? (
                  <ChevronRight
                    aria-hidden="true"
                    className={
                      "size-3 shrink-0 transition-transform duration-150 " +
                      (selected
                        ? "rotate-90 text-primary-foreground/80"
                        : "text-muted-foreground")
                    }
                  />
                ) : null}
              </span>
            </button>
          );
        })}

        {untaggedCount > 0 ? (
          <button
            type="button"
            ref={(el) => {
              if (el) itemRefs.current.set(UNTAGGED_FILTER, el);
              else itemRefs.current.delete(UNTAGGED_FILTER);
            }}
            onClick={(e) => onToggleTag(UNTAGGED_FILTER, isAdditive(e))}
            aria-pressed={activeSet.has(UNTAGGED_FILTER)}
            className={chipClass(activeSet.has(UNTAGGED_FILTER))}
          >
            <span className={badgeClass(activeSet.has(UNTAGGED_FILTER))}>
              {untaggedCount}
            </span>
            <span
              className={
                "flex min-w-0 items-center px-2.5 text-sm " +
                (activeSet.has(UNTAGGED_FILTER)
                  ? "text-primary-foreground"
                  : "text-muted-foreground")
              }
            >
              <span className="truncate">Untagged</span>
            </span>
          </button>
        ) : null}

        {/* Multi-filter toggle (+) for touch/mobile */}
        <button
          type="button"
          onClick={() => setMultiMode((prev) => !prev)}
          aria-pressed={multiMode}
          aria-label="Combine multiple tags"
          title="Combine multiple tags (or hold Shift/Cmd)"
          className={
            "relative inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[3px] border font-mono outline-none transition-[color,background-color,border-color,scale] duration-150 ease-out before:absolute before:inset-x-0 before:-inset-y-2 before:content-[''] active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-ring " +
            (multiMode
              ? "border-primary bg-primary text-primary-foreground"
              : "border-white/10 bg-white/5 text-muted-foreground hover:bg-white/10 hover:text-foreground")
          }
        >
          <Plus aria-hidden="true" className="size-3.5" />
        </button>

        {/* Manage tags button */}
        <button
          type="button"
          onClick={onOpenManager}
          aria-label="Manage tags"
          title="Manage tags"
          className="relative inline-flex h-7 shrink-0 items-center gap-1 rounded-[3px] border border-white/10 bg-white/5 px-2 font-mono text-xs text-muted-foreground outline-none transition-[color,background-color,border-color,scale] duration-150 ease-out before:absolute before:inset-x-0 before:-inset-y-2 before:content-[''] active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-ring hover:bg-white/10 hover:text-foreground"
        >
          <Tags aria-hidden="true" className="size-3.5" />
          <span className="hidden sm:inline">Manage</span>
        </button>

        {showClear ? (
          <button
            type="button"
            onClick={onClear}
            className="relative inline-flex shrink-0 items-center gap-1 rounded-[3px] px-3 py-1 font-mono text-sm text-muted-foreground outline-none transition-[color,background-color,scale] duration-150 ease-out before:absolute before:inset-x-0 before:-inset-y-2 before:content-[''] active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-ring hover:bg-white/10 hover:text-foreground"
          >
            <X className="size-3.5" />
            Clear
          </button>
        ) : null}
      </ScrollRail>

      {/* Row 2: Contextual sub-tag rail */}
      {activeRootNode ? (
        <ScrollRail
          depsKey={row2Deps}
          ariaLabel={`Sub-tags under ${activeRootNode.label}`}
          className="flex flex-nowrap items-center justify-start gap-1.5 overflow-x-auto overscroll-x-contain border-t border-white/10 bg-white/[0.02] px-5 py-2 scrollbar-none md:flex-wrap md:justify-center md:overflow-visible md:px-8"
        >
          <button
            type="button"
            onClick={() => onToggleTag(activeRootNode.fullPath, false)}
            aria-pressed={activeSet.has(activeRootNode.fullPath)}
            className={chipClass(activeSet.has(activeRootNode.fullPath))}
          >
            <span className={badgeClass(activeSet.has(activeRootNode.fullPath))}>
              {activeRootNode.count}
            </span>
            <span
              className={
                "flex min-w-0 items-center px-2.5 text-xs " +
                (activeSet.has(activeRootNode.fullPath)
                  ? "text-primary-foreground"
                  : "text-foreground")
              }
            >
              <span className="truncate">All {activeRootNode.label}</span>
            </span>
          </button>

          {activeRootNode.children.map((child) => {
            const selected = isChildHighlighted(child);
            const hasChildren = child.children.length > 0;
            return (
              <button
                key={child.fullPath}
                type="button"
                ref={(el) => {
                  if (el) subItemRefs.current.set(child.fullPath, el);
                  else subItemRefs.current.delete(child.fullPath);
                }}
                onClick={(e) => onToggleTag(child.fullPath, isAdditive(e))}
                aria-pressed={selected}
                className={chipClass(selected)}
              >
                <span className={badgeClass(selected)}>{child.count}</span>
                <span
                  className={
                    "flex min-w-0 items-center gap-1 px-2.5 text-xs " +
                    (selected ? "text-primary-foreground" : "text-foreground")
                  }
                >
                  <span className="truncate">{child.label}</span>
                  {hasChildren ? (
                    <ChevronRight
                      aria-hidden="true"
                      className={
                        "size-3 shrink-0 transition-transform duration-150 " +
                        (selected
                          ? "rotate-90 text-primary-foreground/80"
                          : "text-muted-foreground")
                      }
                    />
                  ) : null}
                </span>
              </button>
            );
          })}
        </ScrollRail>
      ) : null}

      {/* Row 3: Depth-3 grandchild tags when a depth-2 child with children is active */}
      {activeDepth2Node ? (
        <ScrollRail
          depsKey={row3Deps}
          ariaLabel={`Sub-tags under ${activeDepth2Node.fullPath}`}
          className="flex flex-nowrap items-center justify-start gap-1.5 overflow-x-auto overscroll-x-contain border-t border-white/5 bg-white/[0.015] px-5 py-1.5 scrollbar-none md:flex-wrap md:justify-center md:overflow-visible md:px-8"
        >
          <span className="shrink-0 pr-1 font-mono text-[11px] text-muted-foreground">
            {activeDepth2Node.label} /
          </span>
          {activeDepth2Node.children.map((grandchild) => {
            const selected = isChildHighlighted(grandchild);
            return (
              <button
                key={grandchild.fullPath}
                type="button"
                ref={(el) => {
                  if (el) subItemRefs.current.set(grandchild.fullPath, el);
                  else subItemRefs.current.delete(grandchild.fullPath);
                }}
                onClick={(e) => onToggleTag(grandchild.fullPath, isAdditive(e))}
                aria-pressed={selected}
                className={chipClass(selected)}
              >
                <span className={badgeClass(selected)}>{grandchild.count}</span>
                <span
                  className={
                    "flex min-w-0 items-center px-2.5 text-xs " +
                    (selected ? "text-primary-foreground" : "text-foreground")
                  }
                >
                  <span className="truncate">{grandchild.label}</span>
                </span>
              </button>
            );
          })}
        </ScrollRail>
      ) : null}

      {/* Active multi-filter summary strip */}
      {activeTags.length > 1 ? (
        <div
          aria-label="Active tag filters"
          className="flex flex-wrap items-center justify-start gap-1.5 border-t border-white/10 bg-black-cherry/20 px-5 py-1.5 md:justify-center md:px-8"
        >
          <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            Matching:
          </span>
          {activeTags.map((tag) => (
            <span
              key={tag}
              className="inline-flex h-6 items-center gap-1 rounded-[3px] border border-primary/40 bg-primary/15 px-2 font-mono text-xs text-foreground"
            >
              {renderTagPath(tag)}
              <button
                type="button"
                onClick={() => onToggleTag(tag, true)}
                aria-label={`Remove ${tag === UNTAGGED_FILTER ? "Untagged" : tag} filter`}
                className="-mr-0.5 grid size-4 place-items-center rounded-[2px] text-muted-foreground transition-colors hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X aria-hidden="true" className="size-3" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
