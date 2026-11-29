"use client";

import { useEffect, useState } from "react";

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
  const [theme, setTheme] = useState<Theme>("light");

  // The server cannot know the stored preference, so sync after mount.
  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY) as Theme | null;
    if (stored && ORDER.includes(stored)) setTheme(stored);
  }, []);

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
