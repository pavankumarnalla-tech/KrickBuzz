export default function FeatureCard({ icon: Icon, title, description }) {
  return (
    <article className="rounded-xl border border-zinc-800/80 bg-[#111614] p-6 transition-colors hover:border-zinc-700/80">
      <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-lg border border-emerald-800/50 bg-emerald-950/60 text-emerald-400">
        {Icon && <Icon className="h-5 w-5" aria-hidden="true" />}
      </div>
      <h3 className="text-base font-semibold text-white">{title}</h3>
      <p className="mt-2 text-sm text-zinc-400 leading-relaxed">{description}</p>
    </article>
  );
}
