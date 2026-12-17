"use client";

import { RefreshCw, Search } from "lucide-react";
import { useSearchParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { SearchHit } from "@aistudy/domain";
import { PageHeader, ContentGrid, ui } from "../design/ui";
import { SearchResults } from "./search-results";
import { createSearchApi } from "./search-api";
import { SEARCH_DEBOUNCE_MS } from "./command-palette-model";

export function SearchWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchApi = useMemo(() => createSearchApi(), []);
  const urlQuery = searchParams.get("q") ?? "";
  const [query, setQuery] = useState(urlQuery);
  const [composing, setComposing] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => setQuery(urlQuery), [urlQuery]);

  useEffect(() => {
    if (composing) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setHits([]);
      setLoading(false);
      setError("");
      return;
    }
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = window.setTimeout(() => {
      searchApi.search(trimmed, 40, controller.signal)
        .then((nextHits) => {
          if (active) setHits(nextHits);
        })
        .catch(() => {
          if (active && !controller.signal.aborted) setError("搜索暂时不可用，请稍后再试。");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, composing, reloadToken, searchApi]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextQuery = query.trim();
    router.replace(nextQuery ? `/opening/search?q=${encodeURIComponent(nextQuery)}` : "/opening/search", { scroll: false });
  }

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col bg-bg text-text"><PageHeader title="搜索" /><div className="min-h-0 flex-1 overflow-y-auto"><ContentGrid className="mx-auto max-w-[1040px] px-4 py-6 sm:px-6">

      <form className="flex flex-wrap gap-3" onSubmit={submitSearch} role="search">
        <label className="sr-only" htmlFor="global-search-input">搜索内容</label>
        <div className="flex min-w-0 flex-1 items-center gap-3 rounded-lg border border-line bg-surface px-3 focus-within:border-focus-ring focus-within:ring-2 focus-within:ring-focus-ring">
          <Search aria-hidden="true" className="shrink-0 text-text-2" size={18} />
          <input
            className="min-w-0 flex-1 bg-transparent py-2 text-base text-text focus:outline-none placeholder:text-text-2 sm:text-sm md:py-1.5"
            id="global-search-input"
            onChange={(event) => setQuery(event.target.value)}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={(event) => {
              setComposing(false);
              setQuery(event.currentTarget.value);
            }}
            placeholder="搜索笔记、课程与资料，回车搜索"
            autoFocus
            enterKeyHint="search"
            value={query}
          />
        </div>
        <button className={`${ui.primary} ${query.trim() ? "" : "sr-only"}`} disabled={!query.trim()} type="submit">
          搜索
        </button>
      </form>

      <div aria-live="polite">
        {loading ? <p className="border-t border-line py-8 text-sm text-text-2">正在搜索…</p> : null}
        {error ? <div className="flex items-center gap-3 border-t border-line py-8" role="alert"><p className="text-sm text-danger">{error}</p><button aria-label="重试搜索" className="inline-flex min-h-10 md:min-h-8 items-center gap-2 rounded-md border border-line px-3 text-xs text-text hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring" onClick={() => setReloadToken((value) => value + 1)} title="重试搜索" type="button"><RefreshCw aria-hidden="true" size={14} />重试</button></div> : null}
        {!loading && !error ? <SearchResults hits={hits} query={query} /> : null}
      </div>
    </ContentGrid></div></section>
  );
}
