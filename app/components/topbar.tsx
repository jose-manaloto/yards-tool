import Link from "next/link";
import { signOutAction } from "../actions";
import { Logo } from "./logo";

export function Topbar({
  name,
  teamName,
  role,
}: {
  name: string;
  teamName?: string;
  role: "MEMBER" | "HR_ADMIN";
}) {
  return (
    <header className="topbar">
      <div className="wrap">
        <Link href="/" className="brand">
          <Logo />
          <span className="who">
            {name}
            {teamName ? ` · ${teamName}` : ""} · {role === "HR_ADMIN" ? "HR admin" : "Member"}
          </span>
        </Link>
        <form action={signOutAction}>
          <button type="submit" className="ghost">
            Switch person
          </button>
        </form>
      </div>
    </header>
  );
}
