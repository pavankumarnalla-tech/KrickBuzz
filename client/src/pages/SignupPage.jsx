import { Link } from 'react-router-dom';
import { UserPlus } from 'lucide-react';
import Button from '../components/ui/Button';

export default function SignupPage() {
  const handleSubmit = (e) => {
    e.preventDefault();
  };

  return (
    <section className="mx-auto max-w-md px-4 sm:px-6 py-16 sm:py-24">
      <div className="rounded-xl border border-zinc-800 bg-[#111614] p-6 sm:p-8">
        <div className="mb-6">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-300">
            <UserPlus className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            Phase 1 Placeholder
          </span>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-white">
            Create your account
          </h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            Account registration is not yet active in Phase 1 and will be enabled in a future phase.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="signup-username"
              className="block text-sm font-medium text-zinc-300 mb-1.5"
            >
              Username
            </label>
            <input
              id="signup-username"
              name="username"
              type="text"
              autoComplete="username"
              placeholder="cricketfan"
              className="w-full rounded-lg border border-zinc-800 bg-[#0b0f0d] px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-emerald-700 focus:outline-none focus:ring-1 focus:ring-emerald-700"
            />
          </div>

          <div>
            <label
              htmlFor="signup-email"
              className="block text-sm font-medium text-zinc-300 mb-1.5"
            >
              Email address
            </label>
            <input
              id="signup-email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              className="w-full rounded-lg border border-zinc-800 bg-[#0b0f0d] px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-emerald-700 focus:outline-none focus:ring-1 focus:ring-emerald-700"
            />
          </div>

          <div>
            <label
              htmlFor="signup-password"
              className="block text-sm font-medium text-zinc-300 mb-1.5"
            >
              Password
            </label>
            <input
              id="signup-password"
              name="password"
              type="password"
              autoComplete="new-password"
              placeholder="Create a password"
              className="w-full rounded-lg border border-zinc-800 bg-[#0b0f0d] px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-emerald-700 focus:outline-none focus:ring-1 focus:ring-emerald-700"
            />
          </div>

          <Button type="submit" variant="primary" className="w-full" disabled>
            Create Account (Available in Phase 2)
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-zinc-400">
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-emerald-400 hover:text-emerald-300">
            Login
          </Link>
        </p>
      </div>
    </section>
  );
}
