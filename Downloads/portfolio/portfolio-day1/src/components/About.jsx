const facts = [
  {
    label: "Currently",
    value: "Frontend Intern at Teyzix Core, building the FlowSync dashboard.",
  },
  {
    label: "Also shipping",
    value: "Flutter app work and BI dashboards across two other internships.",
  },
  {
    label: "Studying",
    value: "Software Engineering — from algorithms to machine learning.",
  },
];

export default function About() {
  return (
    <section id="about" className="px-6 py-24 bg-paper">
      <div className="max-w-6xl mx-auto grid md:grid-cols-[0.9fr,1.1fr] gap-16 items-start">
        {/* Portrait placeholder */}
        <div className="relative">
          <div className="aspect-[4/5] rounded-2xl bg-ink flex items-center justify-center overflow-hidden">
            <span className="font-display text-8xl text-paper/90 select-none">
              ES
            </span>
            <div
              className="absolute inset-0 opacity-[0.06]"
              style={{
                backgroundImage:
                  "linear-gradient(#F7F4EE 1px, transparent 1px), linear-gradient(90deg, #F7F4EE 1px, transparent 1px)",
                backgroundSize: "28px 28px",
              }}
            />
          </div>
          <div className="absolute -bottom-5 -right-5 bg-signal text-ink font-mono text-xs px-4 py-3 rounded-lg shadow-lg">
            based in Pakistan 🇵🇰
          </div>
        </div>

        {/* Copy */}
        <div>
          <p className="font-mono text-xs text-teal tracking-wide mb-3">
            about
          </p>
          <h2 className="font-display text-4xl text-ink mb-6">
            Three internships in, still sweating the details.
          </h2>
          <p className="font-body text-ink/70 leading-relaxed mb-10 max-w-xl">
            I'm Eman — a software engineering student who spends most days
            turning designs into working products. Somewhere between
            debugging a Recharts donut chart and wiring Firebase auth for a
            Flutter app, I picked up a habit of caring about the small
            details: spacing, load states, the moment a button feels right
            to press.
          </p>

          <dl className="space-y-6">
            {facts.map((f, i) => (
              <div
                key={f.label}
                className="flex gap-5 pb-6 border-b border-line last:border-none last:pb-0"
              >
                <dt className="font-mono text-xs text-ink/40 pt-1 w-6 shrink-0">
                  0{i + 1}
                </dt>
                <div>
                  <dt className="font-body font-semibold text-ink text-sm mb-1">
                    {f.label}
                  </dt>
                  <dd className="font-body text-ink/70 text-sm">{f.value}</dd>
                </div>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
