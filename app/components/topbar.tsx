import Link from "next/link";
import { signOutAction } from "../actions";
import { Logo } from "./logo";
import { ThemeToggle } from "./theme-toggle";

export function Topbar({
  name,
  teamName,
  role,
}: {
  name: string;
  teamName?: string;
  role: "MEMBER" | "PEOPLE_ADMIN";
}) {
  return (
    <header className="topbar">
      <div className="wrap">
        <Link href="/" className="brand">
          <Logo />
          <span className="who">
            {name}
            {teamName ? ` · ${teamName}` : ""} · {role === "PEOPLE_ADMIN" ? "People and Culture" : "Member"}
          </span>
        </Link>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <ThemeToggle />
          <form action={signOutAction}>
            <button type="submit" className="ghost">
              Switch person
            </button>
          </form>
        </div>
      </div>
    </header>
  );
}
