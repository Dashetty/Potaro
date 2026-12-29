"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { TAG_DELIMITER, normalizeTag, splitTag } from "@/lib/tags";
import { cn } from "@/lib/utils";

type InlineTagInputProps = {
  value: string[];
  onChange: (value: string[]) => void;
  /** Existing tags across the library, shown as suggestions below the field. */
  options: string[];
};

const EMPTY_QUERY_LIMIT = 24;

function renderTagLabel(tag: string) {
  const parts = splitTag(tag);
  if (parts.length <= 1) {
    return <span className="font-bold">{tag}</span>;
  }
  const leaf = parts[parts.length - 1];
  const parents = parts.slice(0, -1).join(` ${TAG_DELIMITER} `);
  return (
    <>
      <span className="font-normal text-muted-foreground">
        {parents} {TAG_DELIMITER}{" "}
      </span>
      <span className="font-bold">{leaf}</span>
    </>
  );
}

/**
 * Inline tag entry for the add/edit drawer — no floating dropdown (ADR-0001).
 * Enter or `,` converts the typed text into a normalized chip inside the field,
 * Backspace removes the last chip, and matching existing tags sit below the
 * field as square chips that can be tapped to add.
 */
export function InlineTagInput({
  value,
  onChange,
  options,
}: InlineTagInputProps) {
  const [query, setQuery] = useState("");

  const trimmed = query.trim().replace(/,/g, "");
  const normalizedPreview = trimmed ? normalizeTag(trimmed, options) : "";

  const add = (raw: string) => {
    const clean = normalizeTag(raw.replace(/,/g, ""), options);
    if (!clean) return;
    onChange(value.includes(clean) ? value : [...value, clean]);
    setQuery("");
  };

  const remove = (tag: string) => {
    onChange(value.filter((t) => t !== tag));
  };

  const { visibleSuggestions, hiddenCount } = (() => {
    const needle = trimmed.toLocaleLowerCase();
    const available = options.filter((tag) => !value.includes(tag));

    let filtered: string[];
    if (!needle) {
      filtered = available;
    } else if (needle.includes(TAG_DELIMITER)) {
      const prefixMatches: string[] = [];
      const otherMatches: string[] = [];
      for (const tag of available) {
        const lower = tag.toLocaleLowerCase();
        if (lower.startsWith(needle)) {
          prefixMatches.push(tag);
        } else if (lower.includes(needle)) {
          otherMatches.push(tag);
        }
      }
      filtered = [...prefixMatches, ...otherMatches];
    } else {
      filtered = available.filter((tag) =>
        tag.toLocaleLowerCase().includes(needle),
      );
    }

    if (!needle && filtered.length > EMPTY_QUERY_LIMIT) {
      return {
        visibleSuggestions: filtered.slice(0, EMPTY_QUERY_LIMIT),
        hiddenCount: filtered.length - EMPTY_QUERY_LIMIT,
      };
    }

    return { visibleSuggestions: filtered, hiddenCount: 0 };
  })();

  const exactMatch = Boolean(
    normalizedPreview &&
      options.some(
        (tag) =>
          tag.toLocaleLowerCase() === normalizedPreview.toLocaleLowerCase(),
      ),
  );
  const isNestedDraft = normalizedPreview.includes(TAG_DELIMITER);
  const showCreateHint = Boolean(
    normalizedPreview &&
      !exactMatch &&
      (visibleSuggestions.length === 0 || isNestedDraft),
  );

  return (
    <div className="flex w-full flex-col gap-1.5">
      {/* Selected chips + free-text input, inside the field */}
      <div className="flex min-h-11 w-full cursor-text flex-wrap items-center gap-1.5 rounded-[16.8px] border border-border bg-transparent px-2.5 py-1.5 text-sm text-foreground transition-[border-color] focus-within:ring-2 focus-within:ring-foreground/20">
        {value.map((tag) => (
          <span
            key={tag}
            className="inline-flex h-7 max-w-full items-center gap-1 rounded-lg bg-muted px-2 font-mono text-xs text-foreground"
          >
            <span className="truncate">{renderTagLabel(tag)}</span>
            <button
              type="button"
              aria-label={`Remove ${tag}`}
              onClick={() => remove(tag)}
              className="-mr-1 grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden="true" className="size-3" />
            </button>
          </span>
        ))}
        <input
          value={query}
          onChange={(event) => {
            const next = event.target.value;
            if (next.includes(",")) {
              const parts = next.split(",");
              const last = parts.pop() ?? "";
              const nextValue = [...value];
              for (const part of parts) {
                const clean = normalizeTag(part, options);
                if (clean && !nextValue.includes(clean)) {
                  nextValue.push(clean);
                }
              }
              if (nextValue.length !== value.length) {
                onChange(nextValue);
              }
              setQuery(last);
              return;
            }
            setQuery(next);
          }}
          onKeyDown={(event) => {
            // Enter commits the typed tag; ignore composition Enter (IME).
            if (event.key === "Enter") {
              if (event.nativeEvent.isComposing) return;
              event.preventDefault();
              add(trimmed);
              return;
            }
            // Backspace on an empty field removes the last chip.
            if (event.key === "Backspace" && !query && value.length > 0) {
              event.preventDefault();
              remove(value[value.length - 1]);
            }
          }}
          placeholder={value.length ? "" : "Type a tag (e.g. AI/Tokens)…"}
          aria-label="Add tags"
          autoComplete="off"
          className="h-7 min-w-12 flex-1 bg-transparent font-mono text-sm text-foreground outline-none placeholder:text-muted-foreground/60"
        />
      </div>

      {/* Existing tags as square suggestion chips (ADR-0001) */}
      {visibleSuggestions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {visibleSuggestions.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => add(tag)}
              className={cn(
                "shrink-0 rounded-none border border-white/10 bg-white/5 px-2 py-1 font-mono text-sm leading-5 text-foreground transition-colors",
                "hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              )}
            >
              {renderTagLabel(tag)}
            </button>
          ))}
          {hiddenCount > 0 ? (
            <span className="px-1 font-mono text-xs text-muted-foreground">
              +{hiddenCount} more — type to filter
            </span>
          ) : null}
        </div>
      ) : null}

      {showCreateHint ? (
        <p className="px-1 font-mono text-xs text-muted-foreground">
          {isNestedDraft ? (
            <>
              Press Enter to create nested tag &ldquo;{normalizedPreview}&rdquo;
            </>
          ) : (
            <>Press Enter to add &ldquo;{normalizedPreview}&rdquo;</>
          )}
        </p>
      ) : null}
    </div>
  );
}
