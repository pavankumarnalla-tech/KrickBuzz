import { Link, useNavigate } from 'react-router-dom';
import { Activity, LogOut, User } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export function getFooterAuthState({ isAuthenticated, isLoading }) {
  if (isLoading) return 'loading';
  return isAuthenticated ? 'authenticated' : 'guest';
}

export default function Footer() {
  const { user, isAuthenticated, isLoading, logout } = useAuth();
  const navigate = useNavigate();

  const authState = getFooterAuthState({ isAuthenticated, isLoading });

  const scrollToTop = () => {
    window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
  };

  const handleLogout = () => {
    logout();
    navigate('/');
  };

  return (
    <footer className="border-t border-zinc-800/80 bg-[#090d0b]">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 py-10">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="max-w-sm">
            <Link to="/" onClick={scrollToTop} className="inline-flex items-center gap-2 text-white">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-emerald-800 text-white border border-emerald-700/60">
                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span className="text-sm font-semibold tracking-tight">
                Krikbuzz <span className="text-emerald-400">Live</span>
              </span>
            </Link>
            <p className="mt-2.5 text-xs text-zinc-400 leading-relaxed">
              A real-time cricket match centre built for live scores, ball-by-ball commentary,
              community predictions, and AI-powered match insights.
            </p>
          </div>

          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-6 text-xs text-zinc-400">
            <Link to="/" onClick={scrollToTop} className="hover:text-white transition-colors">
              Home
            </Link>
            <Link to="/match/demo" className="hover:text-white transition-colors">
              Live Match Demo
            </Link>
            <Link to="/real-matches" className="hover:text-white transition-colors">
              Real Matches
            </Link>

            {authState === 'guest' && (
              <>
                <Link to="/login" className="hover:text-white transition-colors">
                  Login
                </Link>
                <Link to="/signup" className="hover:text-white transition-colors">
                  Sign Up
                </Link>
              </>
            )}

            {authState === 'authenticated' && (
              <>
                <span className="inline-flex items-center gap-1.5 text-zinc-300">
                  <User className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  <span>{user?.name}</span>
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Logout</span>
                </button>
              </>
            )}
          </nav>
        </div>

        <div className="mt-8 border-t border-zinc-800/70 pt-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-zinc-500">
          <p>&copy; {new Date().getFullYear()} Krikbuzz Live. All rights reserved.</p>
          <p>Simulated Demo Match &amp; Historical Cricket Insights</p>
        </div>
      </div>
    </footer>
  );
}
