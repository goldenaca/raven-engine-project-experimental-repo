import { Link, NavLink } from "react-router-dom";
import RavenLogo from "./RavenLogo";

const links = [
  { to: "/", label: "Trades", end: true },
  { to: "/strategy", label: "Strategy", end: false },
  { to: "/pipeline", label: "Pipeline", end: false },
];

export default function Navbar() {
  return (
    <nav className="sticky top-0 z-50 border-b border-violet-500/20 bg-background/40 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <Link
          to="/"
          className="flex items-center gap-2.5 text-foreground transition-opacity hover:opacity-90"
        >
          <RavenLogo className="h-10 w-10" />
          <span className="font-display text-lg font-bold tracking-[0.22em]">
            RAVEN-ENGINE
          </span>
        </Link>

        <div className="flex items-center gap-1">
          {links.map(({ to, label, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-violet-500/15 text-violet-200"
                    : "text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                }`
              }
            >
              {label}
            </NavLink>
          ))}
        </div>
      </div>
    </nav>
  );
}
