"use client";

import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";

interface LibrarySearchProps {
  value: string;
  onChange: (value: string) => void;
  onOpenChange?: (open: boolean) => void;
}

// A magnifying glass that widens into a search box. The X (or Escape) clears it and folds it
// back into the icon; clicking away with nothing typed folds it too. On phones it fills the
// toolbar row while open (the page hides the other buttons).
export function LibrarySearch({ value, onChange, onOpenChange }: LibrarySearchProps) {
  const [open, setOpenState] = useState(false);
  const onOpenChangeRef = useRef(onOpenChange);
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  });
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChangeRef.current?.(next);
  };
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const close = () => {
    onChange("");
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onPointerDown = (e: PointerEvent) => {
      if (!value && !wrapperRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, value]);

  return (
    <div
      ref={wrapperRef}
      className={`relative h-8 flex items-center rounded-full border transition-[width,background-color,border-color,box-shadow] duration-300 ease-out ${
        open
          ? "w-full sm:w-60 bg-white dark:bg-zinc-900 border-gray-200 dark:border-zinc-700 shadow-sm focus-within:border-light-primary dark:focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-light-primary/15 dark:focus-within:ring-sky-500/20"
          : "w-8 shrink-0 border-transparent hover:bg-gray-100 dark:hover:bg-zinc-800"
      }`}
    >
      <button
        type="button"
        onClick={() => (open ? inputRef.current?.focus() : setOpen(true))}
        aria-label="Search your library"
        aria-expanded={open}
        className={`absolute left-0 top-0 h-full w-8 flex items-center justify-center rounded-full transition-colors ${
          open ? "text-gray-400 dark:text-zinc-500 cursor-text" : "text-gray-500 dark:text-zinc-400 hover:text-light-text dark:hover:text-white"
        }`}
      >
        <Search className="w-4 h-4" />
      </button>
      <input
        ref={inputRef}
        type="text"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            close();
            e.currentTarget.blur();
          }
        }}
        placeholder="Search library"
        tabIndex={open ? 0 : -1}
        aria-hidden={!open}
        className={`w-full h-full bg-transparent pl-8 pr-8 text-sm text-light-text dark:text-white placeholder:text-gray-400 dark:placeholder:text-zinc-500 outline-none transition-opacity duration-200 ${
          open ? "opacity-100 delay-100" : "opacity-0 pointer-events-none"
        }`}
      />
      <button
        type="button"
        onClick={close}
        aria-label="Close search"
        tabIndex={open ? 0 : -1}
        className={`absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-full text-gray-400 dark:text-zinc-500 hover:text-light-text dark:hover:text-white hover:bg-gray-100 dark:hover:bg-zinc-800 transition-all duration-200 ${
          open ? "opacity-100 scale-100 delay-150" : "opacity-0 scale-75 pointer-events-none"
        }`}
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
