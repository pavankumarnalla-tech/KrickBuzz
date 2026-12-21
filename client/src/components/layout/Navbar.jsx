import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Menu, X, Activity } from 'lucide-react';
import Button from '../ui/Button';

const NAV_LINKS = [
  { label: 'Home', to: '/' },
  { label: 'Live Match', to: '/match/demo' },
  { label: 'Predictions', to: '/#features', isHash: true },
];

export default function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-zinc-800/80 bg-[#0b0f0d]/95 backdrop-blur-sm">
      <nav
        aria-label="Primary navigation"
        className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6"
      >
        {/* Brand */}
        <Link
          to="/"
          className="flex items-center gap-2.5 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded-md px-1"
        >
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-800 text-white border border-emerald-700/70">
            <Activity className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-base font-semibold tracking-tight">
            Krikbuzz <span className="text-emerald-400">Live</span>
          </span>
        </Link>

        {/* Desktop links */}
        <div className="hidden md:flex items-center gap-1">
          {NAV_LINKS.map((item) =>
            item.isHash ? (
              <a
                key={item.label}
                href={item.to}
                className="rounded-md px-3 py-2 text-sm font-medium text-zinc-400 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                {item.label}
              </a>
            ) : (
              <NavLink
                key={item.label}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                    isActive ? 'text-white bg-zinc-900' : 'text-zinc-400 hover:text-white'
                  }`
                }
              >
                {item.label}
              </NavLink>
            )
          )}
        </div>

        {/* Desktop Auth Actions */}
        <div className="hidden md:flex items-center gap-2.5">
          <Button to="/login" variant="ghost" size="sm">
            Login
          </Button>
          <Button to="/signup" variant="primary" size="sm">
            Sign Up
          </Button>
        </div>

        {/* Mobile menu button */}
        <button
          type="button"
          className="inline-flex md:hidden items-center justify-center rounded-md p-2 text-zinc-400 hover:bg-zinc-900 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
          aria-expanded={mobileOpen}
          aria-controls="mobile-nav-menu"
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          onClick={() => setMobileOpen((prev) => !prev)}
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </nav>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          id="mobile-nav-menu"
          className="md:hidden border-t border-zinc-800/80 bg-[#0d1210] px-4 py-4 space-y-3"
        >
          <div className="flex flex-col space-y-1">
            {NAV_LINKS.map((item) =>
              item.isHash ? (
                <a
                  key={item.label}
                  href={item.to}
                  onClick={() => setMobileOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-medium text-zinc-300 hover:bg-zinc-900 hover:text-white"
                >
                  {item.label}
                </a>
              ) : (
                <NavLink
                  key={item.label}
                  to={item.to}
                  end={item.to === '/'}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `rounded-md px-3 py-2 text-sm font-medium ${
                      isActive ? 'bg-zinc-900 text-white' : 'text-zinc-300 hover:bg-zinc-900 hover:text-white'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              )
            )}
          </div>
          <div className="flex items-center gap-2 pt-2 border-t border-zinc-800/80">
            <Button
              to="/login"
              variant="secondary"
              size="sm"
              className="flex-1"
              onClick={() => setMobileOpen(false)}
            >
              Login
            </Button>
            <Button
              to="/signup"
              variant="primary"
              size="sm"
              className="flex-1"
              onClick={() => setMobileOpen(false)}
            >
              Sign Up
            </Button>
          </div>
        </div>
      )}
    </header>
  );
}
