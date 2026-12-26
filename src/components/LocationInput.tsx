"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { INPUT } from "./ui";

type Suggestion = {
  lat: number;
  lng: number;
  display_name: string;
};

type Props = {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onSelect: (suggestion: Suggestion) => void;
};

export default function LocationInput({ label, placeholder, value, onChange, onSelect }: Props) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [isFetching, setIsFetching] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isComposingRef = useRef(false);
  // 利用者が入力欄に打った変更のときだけ候補を出す（例チップ・地図選択・候補選択など、プログラムが値を入れたときは出さない）
  const userTypedRef = useRef(false);
  // 古い検索結果が後から届いて候補を開き直さないようにするための連番
  const requestIdRef = useRef(0);

  const fetchSuggestions = useCallback(async (query: string) => {
    const requestId = ++requestIdRef.current;
    if (query.trim().length < 1) {
      setSuggestions([]);
      setIsOpen(false);
      return;
    }
    setIsFetching(true);
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(query)}&limit=5`);
      if (requestId !== requestIdRef.current) return;
      if (!res.ok) { setSuggestions([]); return; }
      const data = await res.json();
      if (requestId !== requestIdRef.current) return;
      const raw: Suggestion[] = Array.isArray(data) ? data : [data];
      const seen = new Set<string>();
      const list = raw.filter((s) => {
        if (seen.has(s.display_name)) return false;
        seen.add(s.display_name);
        return true;
      });
      setSuggestions(list);
      setIsOpen(list.length > 0);
    } catch {
      if (requestId === requestIdRef.current) setSuggestions([]);
    } finally {
      if (requestId === requestIdRef.current) setIsFetching(false);
    }
  }, []);

  // 通常入力（IME変換中でない）のデバウンス検索
  useEffect(() => {
    if (isComposingRef.current) return;
    if (!userTypedRef.current) return;
    userTypedRef.current = false;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => fetchSuggestions(value), 100);
  }, [value, fetchSuggestions]);

  // 経路検索（フォーム送信）が始まったら候補を閉じ、保留中の検索も取り消す
  useEffect(() => {
    const form = containerRef.current?.closest("form");
    if (!form) return;
    const closeOnSubmit = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      userTypedRef.current = false;
      requestIdRef.current++;
      setIsFetching(false);
      setIsOpen(false);
    };
    form.addEventListener("submit", closeOnSubmit);
    return () => form.removeEventListener("submit", closeOnSubmit);
  }, []);

  // 外側クリックでドロップダウンを閉じる
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleSelect = (s: Suggestion) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    requestIdRef.current++;
    onChange(s.display_name.split(",")[0].trim());
    onSelect(s);
    setIsOpen(false);
    setSuggestions([]);
  };

  return (
    <div ref={containerRef} className="relative">
      <label className="block text-sm font-medium text-ink mb-1">{label}</label>
      <div className="relative">
        <input
          value={value}
          onChange={(e) => { userTypedRef.current = true; onChange(e.target.value); }}
          onCompositionStart={() => { isComposingRef.current = true; }}
          onCompositionEnd={(e) => {
            isComposingRef.current = false;
            userTypedRef.current = false;
            // 変換確定時にuseEffectを待たずに直接検索を起動
            if (debounceRef.current) clearTimeout(debounceRef.current);
            fetchSuggestions((e.target as HTMLInputElement).value);
          }}
          onFocus={() => suggestions.length > 0 && setIsOpen(true)}
          placeholder={placeholder}
          aria-label={label}
          className={`h-11 w-full px-3 text-base md:h-10 md:text-sm ${INPUT}`}
        />
        {isFetching && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-sub text-xs" role="status">
            検索しています
          </span>
        )}
      </div>

      {isOpen && suggestions.length > 0 && (
        <ul className="absolute z-50 w-full mt-1 bg-surface border border-line rounded-panel shadow-overlay overflow-hidden">
          {suggestions.map((s, i) => (
            <li key={i}>
              <button
                type="button"
                onMouseDown={() => handleSelect(s)}
                className="w-full text-left px-3 py-2 text-sm hover:bg-primary-tint border-b border-line last:border-0"
              >
                <span className="font-medium text-ink">
                  {s.display_name.split(",")[0].trim()}
                </span>
                {s.display_name.includes(",") && (
                  <span className="block text-xs text-ink-sub truncate">
                    {s.display_name.split(",").slice(1).join(",").trim()}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
