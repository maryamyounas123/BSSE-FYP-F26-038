const testimonials = [
  {
    quote:
      "Eman picked up our design system in a day and started shipping clean, consistent components immediately.",
    name: "Ayesha Raza",
    role: "Product Lead (dummy)",
  },
  {
    quote:
      "Every PR came with thoughtful edge-case handling — responsive breakpoints, loading states, all of it.",
    name: "Hamza Tariq",
    role: "Engineering Mentor (dummy)",
  },
  {
    quote:
      "Great communicator. Flagged blockers early instead of letting them pile up before a deadline.",
    name: "Sara Iqbal",
    role: "Team Supervisor (dummy)",
  },
];

export default function Testimonials() {
  return (
    <section id="testimonials" className="px-6 py-24 bg-paper">
      <div className="max-w-6xl mx-auto">
        <p className="font-mono text-xs text-teal tracking-wide mb-3">
          testimonials
        </p>
        <h2 className="font-display text-4xl text-ink mb-4 max-w-xl">
          Kind words from people I've worked with.
        </h2>
        <p className="font-body text-ink/60 max-w-lg mb-14">
          Placeholder quotes for now, structured the way real ones will slot
          in later.
        </p>

        <div className="grid md:grid-cols-3 gap-6">
          {testimonials.map((t) => (
            <div
              key={t.name}
              className="rounded-xl border border-line bg-white/40 p-7 flex flex-col"
            >
              <span className="font-display text-4xl text-teal/40 leading-none mb-3">
                "
              </span>
              <p className="font-body text-sm text-ink/70 mb-6 flex-1">
                {t.quote}
              </p>
              <div className="flex items-center gap-3 pt-4 border-t border-line">
                <div className="w-9 h-9 rounded-full bg-ink text-paper font-mono text-xs flex items-center justify-center shrink-0">
                  {t.name
                    .split(" ")
                    .map((n) => n[0])
                    .join("")}
                </div>
                <div>
                  <p className="font-body text-sm font-semibold text-ink">
                    {t.name}
                  </p>
                  <p className="font-mono text-[11px] text-ink/50">
                    {t.role}
                  </p>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
