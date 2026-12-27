import {
  Activity,
  MessageSquareText,
  TrendingUp,
  Trophy,
  Users,
  Sparkles,
  ArrowRight,
} from 'lucide-react';
import Button from '../components/ui/Button';
import SectionHeading from '../components/common/SectionHeading';
import FeatureCard from '../components/common/FeatureCard';
import MatchPreview from '../components/common/MatchPreview';
import { useAuth } from '../context/AuthContext';

export function getSecondaryHeroCta(isAuthenticated) {
  return isAuthenticated
    ? { label: 'Explore Predictions', to: '/predictions' }
    : { label: 'Join the Community', to: '/signup' };
}

const FEATURES = [
  {
    icon: Activity,
    title: 'Live Scoreboard',
    description:
      'WebSocket-powered scoreboard for the simulated demo match with runs, wickets, overs, extras, and active player stats.',
  },
  {
    icon: MessageSquareText,
    title: 'Ball-by-Ball Commentary',
    description:
      'Structured delivery feed paired with AI-generated broadcast commentary persisted for each ball.',
  },
  {
    icon: TrendingUp,
    title: 'Match Predictions',
    description:
      'Lock in run-range predictions (0–5, 6–10, 11+) before each over starts and earn points when the over completes.',
  },
  {
    icon: Trophy,
    title: 'Fan Leaderboard',
    description:
      'Ranked match standings awarding 10 points for exact over predictions and 3 points for adjacent buckets.',
  },
  {
    icon: Users,
    title: 'Live Fan Chat',
    description:
      'Real-time match chat room with persistent history, rate limiting, and automated content moderation.',
  },
  {
    icon: Sparkles,
    title: 'AI Match Assistant',
    description:
      'Conversational cricket AI grounded in live simulated match state, conversation memory, and historical OpenCricket data.',
  },
];

export default function LandingPage() {
  const { isAuthenticated } = useAuth();
  const secondaryCta = getSecondaryHeroCta(isAuthenticated);

  return (
    <div>
      {/* Hero Section */}
      <section className="border-b border-zinc-800/80 bg-[#0b0f0d]">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-16 sm:py-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-7">
              <p className="inline-flex items-center gap-2 rounded-full border border-emerald-800/60 bg-emerald-950/60 px-3 py-1 text-xs font-medium text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                Real-Time Cricket Match Centre
              </p>
              <h1 className="mt-5 text-3xl sm:text-5xl font-semibold tracking-tight text-white leading-[1.15]">
                Every delivery, prediction, and match insight in one place.
              </h1>
              <p className="mt-5 max-w-xl text-base text-zinc-400 leading-relaxed">
                Krikbuzz Live brings together live cricket scoreboards, ball-by-ball commentary,
                community predictions, fan chat, and AI-assisted match analysis in a fast,
                distraction-free broadcast interface.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3.5">
                <Button to="/match/demo" variant="primary" size="lg">
                  Explore Live Match
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
                {secondaryCta && (
                  <Button to={secondaryCta.to} variant="secondary" size="lg">
                    {secondaryCta.label}
                  </Button>
                )}
              </div>
            </div>

            {/* Cricket Broadcast Visual Treatment */}
            <div className="lg:col-span-5">
              <div className="rounded-xl border border-zinc-800 bg-[#111614] p-5">
                <div className="flex items-center justify-between border-b border-zinc-800/80 pb-3 text-xs text-zinc-400">
                  <span className="font-medium text-zinc-200">Match Centre Telemetry</span>
                  <span className="text-emerald-400 font-medium">Broadcast Ready</span>
                </div>

                {/* Minimal SVG Cricket Pitch Diagram */}
                <div className="my-5 flex items-center justify-center rounded-lg border border-zinc-800/70 bg-[#0d1210] py-6 px-4">
                  <svg
                    viewBox="0 0 320 120"
                    className="w-full max-w-[280px] h-auto"
                    role="img"
                    aria-label="Cricket pitch schematic"
                  >
                    {/* Outfield oval */}
                    <ellipse
                      cx="160"
                      cy="60"
                      rx="145"
                      ry="50"
                      fill="#0f1b14"
                      stroke="#1f3b2c"
                      strokeWidth="1.5"
                    />
                    {/* 30-yard circle */}
                    <ellipse
                      cx="160"
                      cy="60"
                      rx="90"
                      ry="32"
                      fill="none"
                      stroke="#274c38"
                      strokeWidth="1"
                      strokeDasharray="4 4"
                    />
                    {/* Pitch strip */}
                    <rect
                      x="116"
                      y="51"
                      width="88"
                      height="18"
                      rx="2"
                      fill="#1c2721"
                      stroke="#355e47"
                      strokeWidth="1"
                    />
                    {/* Crease lines */}
                    <line x1="128" y1="51" x2="128" y2="69" stroke="#527962" strokeWidth="1" />
                    <line x1="192" y1="51" x2="192" y2="69" stroke="#527962" strokeWidth="1" />
                    {/* Wickets */}
                    <circle cx="123" cy="60" r="2" fill="#10b981" />
                    <circle cx="197" cy="60" r="2" fill="#10b981" />
                  </svg>
                </div>

                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-lg border border-zinc-800/70 bg-[#0d1210] py-2.5 px-2">
                    <p className="text-xs text-zinc-500">Updates</p>
                    <p className="mt-0.5 text-sm font-medium text-white">Ball-by-Ball</p>
                  </div>
                  <div className="rounded-lg border border-zinc-800/70 bg-[#0d1210] py-2.5 px-2">
                    <p className="text-xs text-zinc-500">Community</p>
                    <p className="mt-0.5 text-sm font-medium text-white">Predictions</p>
                  </div>
                  <div className="rounded-lg border border-zinc-800/70 bg-[#0d1210] py-2.5 px-2">
                    <p className="text-xs text-zinc-500">Insights</p>
                    <p className="mt-0.5 text-sm font-medium text-white">Ask AI</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Demo Match Preview Section */}
      <section className="border-b border-zinc-800/80 bg-[#0d1210]">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-16 sm:py-20">
          <SectionHeading
            eyebrow="Match Centre Preview"
            title="Simulated Demo Match Preview"
            description="Static preview of our fictional demo teams. Open the Match Centre to follow the live server-side simulator over WebSockets."
          />
          <div className="mt-8">
            <MatchPreview />
          </div>
        </div>
      </section>

      {/* Feature Overview Section */}
      <section id="features" className="bg-[#0b0f0d]">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-16 sm:py-20">
          <SectionHeading
            eyebrow="Explore Krikbuzz Live"
            title="Built for live match engagement"
            description="Follow the simulated demo match in real time, lock over-by-over predictions, chat with fans, and ask the AI assistant about live demo state or historical cricket records."
          />

          <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {FEATURES.map((feature) => (
              <FeatureCard
                key={feature.title}
                icon={feature.icon}
                title={feature.title}
                description={feature.description}
              />
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
