"use client";

import { useEffect, useState } from "react";

type Theme = "light" | "dark" | "system";

const STORAGE_KEY = "yards-theme";
const ORDER: Theme[] = ["system", "light", "dark"];

const LABEL: Record<Theme, string> = {
  system: "Auto",
  light: "Light",
  dark: "Dark",
};

/**
 * Cycles system → light → dark. The choice is written to data-theme on <html>
 * and persisted, with the initial read done by an inline script in the layout
 * so the page never paints the wrong theme first.
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("system");

  // The server cannot know the stored preference, so sync after mount.
  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY) as Theme | null;
    if (stored && ORDER.includes(stored)) setTheme(stored);
  }, []);

  function cycle() {
    const next = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
    setTheme(next);
    localStorage.setItem(STORAGE_KEY, next);
    const root = document.documentElement;
    if (next === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", next);
  }

  return (
    <button type="button" className="ghost" onClick={cycle} aria-label={`Theme: ${LABEL[theme]}`}>
      {theme === "dark" ? "☾" : theme === "light" ? "☀" : "◐"} {LABEL[theme]}
    </button>
  );
}
