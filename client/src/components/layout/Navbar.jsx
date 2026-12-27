import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Menu, X, Activity, LogOut, User } from 'lucide-react';
import Button from '../ui/Button';
import { useAuth } from '../../context/AuthContext';

const NAV_LINKS = [
  { label: 'Home', to: '/' },
  { label: 'Live Match', to: '/match/demo' },
  { label: 'Predictions', to: '/predictions' },
];

export default function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    setMobileOpen(false);
    navigate('/');
  };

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
              <Link
                key={item.label}
                to={item.to}
                className="rounded-md px-3 py-2 text-sm font-medium text-zinc-400 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                {item.label}
              </Link>
            ) : (
              <NavLink
                key={item.label}
                to={item.to}
                end={item.to === '/'}
                onClick={() => {
                  if (item.to === '/') {
                    window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
                  }
                }}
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
          {isAuthenticated ? (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-[#111614] px-3 py-1.5 text-xs font-medium text-zinc-200">
                <User className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>{user?.name}</span>
                {user?.role === 'ADMIN' && (
                  <span className="ml-1 rounded bg-emerald-950 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400 border border-emerald-800/60">
                    ADMIN
                  </span>
                )}
              </span>
              <Button variant="ghost" size="sm" onClick={handleLogout}>
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Logout
              </Button>
            </>
          ) : (
            <>
              <Button to="/login" variant="ghost" size="sm">
                Login
              </Button>
              <Button to="/signup" variant="primary" size="sm">
                Sign Up
              </Button>
            </>
          )}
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

      {/* Mobile 1-tap quick navigation bar */}
      <div
        aria-label="Mobile quick navigation"
        className="flex md:hidden items-center justify-around gap-1 border-t border-zinc-800/70 bg-[#0b0f0d] px-2 py-1"
      >
        {NAV_LINKS.map((item) => (
          <NavLink
            key={`mobile-bar-${item.label}`}
            to={item.to}
            end={item.to === '/'}
            onClick={() => {
              setMobileOpen(false);
              if (item.to === '/') {
                window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
              }
            }}
            className={({ isActive }) =>
              `min-h-[40px] flex-1 flex items-center justify-center rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                isActive
                  ? 'bg-zinc-900 text-white'
                  : 'text-zinc-300 hover:bg-zinc-900/60 hover:text-white'
              }`
            }
          >
            {item.label}
          </NavLink>
        ))}
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          id="mobile-nav-menu"
          className="md:hidden border-t border-zinc-800/80 bg-[#0d1210] px-4 py-4 space-y-3"
        >
          <div className="flex flex-col space-y-1">
            {NAV_LINKS.map((item) =>
              item.isHash ? (
                <Link
                  key={item.label}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-medium text-zinc-300 hover:bg-zinc-900 hover:text-white"
                >
                  {item.label}
                </Link>
              ) : (
                <NavLink
                  key={item.label}
                  to={item.to}
                  end={item.to === '/'}
                  onClick={() => {
                    setMobileOpen(false);
                    if (item.to === '/') {
                      window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
                    }
                  }}
                  className={({ isActive }) =>
                    `min-h-[44px] flex items-center rounded-md px-3 py-2.5 text-sm font-medium ${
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
            {isAuthenticated ? (
              <>
                <span className="flex-1 truncate text-xs font-medium text-zinc-300 px-2">
                  Signed in as {user?.name}
                </span>
                <Button variant="secondary" size="sm" onClick={handleLogout}>
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Logout
                </Button>
              </>
            ) : (
              <>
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
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
