function Navbar() {
  const links = [
    { label: "Trades", active: true },
    { label: "Strategy", active: false },
    { label: "Pipeline", active: false },
  ];
  return (
    <nav className="sticky top-0 z-40 border-b border-violet-500/20 backdrop-blur-md" style={{ background: "rgba(10,10,10,0.4)" }}>
      <div className="mx-auto max-w-6xl flex items-center justify-between px-4 py-3">
        <a href="#" className="flex items-center gap-2.5 text-white hover:opacity-90 transition-opacity">
          {/* Placeholder raven glyph */}
          <span className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-violet-500/30 bg-violet-500/10">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-violet-200">
              <path d="M4 13c3-2 6-2 8 0 2-2 5-2 8 0M5 17c3-1 5-1 7 0 2-1 4-1 7 0M7 9c1.5-1 3-1 5 0 2-1 3.5-1 5 0" strokeLinecap="round"/>
            </svg>
          </span>
          <span className="font-display text-lg font-bold tracking-[0.22em]">RAVEN-ENGINE</span>
        </a>

        <div className="flex items-center gap-1">
          {links.map(l => (
            <a key={l.label} href="#"
               className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                 l.active ? "bg-violet-500/15 text-violet-200" : "text-white/50 hover:bg-white/5 hover:text-white"
               }`}>
              {l.label}
            </a>
          ))}
        </div>
      </div>
    </nav>
  );
}

window.Navbar = Navbar;
