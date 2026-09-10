"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  useEffect,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  buildListFilterSearch,
  clearListFilters,
  readListFilters,
  saveListFilters,
  urlHasListFilters,
} from "@/lib/portal-list-filters";

function filteredListHref(path: string, keys: readonly string[]): string {
  const saved = readListFilters(path, keys);
  if (!saved) return path;
  const qs = buildListFilterSearch(saved, keys);
  return qs ? `${path}?${qs}` : path;
}

function isModifiedClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}

type RestoreListFiltersProps = {
  path: string;
  keys: readonly string[];
  /** Used when the URL is empty and nothing is saved (e.g. attendance defaults). */
  fallback?: Record<string, string>;
};

/**
 * On a clean list URL, restore last-used filters from localStorage.
 * When the URL already has filter keys, save them as the new last-used set.
 */
export function RestoreListFilters(props: RestoreListFiltersProps) {
  return (
    <Suspense fallback={null}>
      <RestoreListFiltersInner {...props} />
    </Suspense>
  );
}

function RestoreListFiltersInner({
  path,
  keys,
  fallback,
}: RestoreListFiltersProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  const fallbackKey = fallback ? JSON.stringify(fallback) : "";

  useEffect(() => {
    const current = new URLSearchParams(search);
    if (urlHasListFilters(current, keys)) {
      saveListFilters(path, current, keys);
      return;
    }

    const saved = readListFilters(path, keys);
    const values =
      saved ??
      (fallbackKey ? (JSON.parse(fallbackKey) as Record<string, string>) : null);
    if (!values || Object.keys(values).length === 0) return;

    const qs = buildListFilterSearch(values, keys);
    if (!qs) return;
    router.replace(`${path}?${qs}`, { scroll: false });
  }, [fallbackKey, keys, path, router, search]);

  return null;
}

type PersistListFiltersFormProps = {
  path: string;
  keys: readonly string[];
  children: ReactNode;
  className?: string;
  method?: "get";
};

/** Native GET form that also writes the submitted filters to localStorage. */
export function PersistListFiltersForm({
  path,
  keys,
  children,
  className,
  method = "get",
}: PersistListFiltersFormProps) {
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const fd = new FormData(event.currentTarget);
    const params = new URLSearchParams();
    for (const [key, value] of fd.entries()) {
      if (typeof value === "string" && value.trim()) {
        params.set(key, value.trim());
      }
    }
    saveListFilters(path, params, keys);
  }

  return (
    <form method={method} className={className} onSubmit={onSubmit}>
      {children}
    </form>
  );
}

type ClearListFiltersLinkProps = {
  path: string;
  href: string;
  className?: string;
  children: ReactNode;
};

export function ClearListFiltersLink({
  path,
  href,
  className,
  children,
}: ClearListFiltersLinkProps) {
  return (
    <Link
      href={href}
      className={className}
      onClick={() => {
        clearListFilters(path);
      }}
    >
      {children}
    </Link>
  );
}

type FilteredListBackLinkProps = {
  path: string;
  keys: readonly string[];
  className?: string;
  children: ReactNode;
};

/**
 * Back/cancel to a list. On click, push the last-used filters so the first
 * SSR of the list is already filtered (localStorage restore is too late).
 */
export function FilteredListBackLink({
  path,
  keys,
  className,
  children,
}: FilteredListBackLinkProps) {
  const router = useRouter();

  return (
    <Link
      href={path}
      className={className}
      onClick={(event) => {
        if (isModifiedClick(event)) return;
        event.preventDefault();
        router.push(filteredListHref(path, keys));
      }}
    >
      {children}
    </Link>
  );
}

type FilteredListLeaveLinkProps = {
  path: string;
  keys: readonly string[];
  href: string;
  className?: string;
  children: ReactNode;
  scroll?: boolean;
  "aria-label"?: string;
};

/** Save the current list query, then navigate to an item (or create/edit). */
export function FilteredListLeaveLink({
  path,
  keys,
  href,
  className,
  children,
  scroll = false,
  "aria-label": ariaLabel,
}: FilteredListLeaveLinkProps) {
  return (
    <Link
      href={href}
      scroll={scroll}
      className={className}
      aria-label={ariaLabel}
      onClick={() => {
        saveListFilters(
          path,
          new URLSearchParams(window.location.search),
          keys,
        );
      }}
    >
      {children}
    </Link>
  );
}
