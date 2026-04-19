import { Outlet } from "react-router-dom";
import Navbar from "./Navbar";

export default function Layout() {
  return (
    <div className="min-h-screen">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10"
        style={{
          background:
            "linear-gradient(to top right, oklch(0.10 0 0) 0%, oklch(0.13 0.02 290) 50%, oklch(0.20 0.08 290) 100%)",
          willChange: "transform",
        }}
      />
      <Navbar />
      <main>
        <Outlet />
      </main>
    </div>
  );
}
