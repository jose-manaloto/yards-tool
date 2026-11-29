"use client";

import { useState } from "react";

type Theme = "light" | "dark";

const STORAGE_KEY = "yards-theme";
const ORDER: Theme[] = ["light", "dark"];

const LABEL: Record<Theme, string> = {
  light: "Light",
  dark: "Dark",
};

/**
 * Toggles light and dark. Light is the default and the system preference is
 * deliberately ignored: the palette is designed light, and a demo should look
 * the same on every machine it is shown on.
 *
 * The choice is written to data-theme on <html> and persisted, with the
 * initial read done by an inline script in the layout so the page never
 * paints the wrong theme first.
 */
export function ThemeToggle() {
  // Read lazily rather than in an effect: an effect would render once with
  // the wrong label and then correct it. The inline script in the layout has
  // already applied the theme to <html> before this mounts, so the only job
  // here is to show the matching label.
  const [theme, setTheme] = useState<Theme>(() => {
    if (typeof window === "undefined") return "light";
    const stored = window.localStorage.getItem(STORAGE_KEY) as Theme | null;
    return stored && ORDER.includes(stored) ? stored : "light";
  });

  function cycle() {
    const next = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
    setTheme(next);
    localStorage.setItem(STORAGE_KEY, next);
    document.documentElement.setAttribute("data-theme", next);
  }

  return (
    <button type="button" className="ghost" onClick={cycle} aria-label={`Theme: ${LABEL[theme]}`}>
      {theme === "dark" ? "☾" : "☀"} {LABEL[theme]}
    </button>
  );
}
