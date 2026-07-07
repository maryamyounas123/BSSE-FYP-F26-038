const services = [
  {
    title: "Frontend Development",
    desc: "React + Tailwind builds that match your design file pixel for pixel, not roughly.",
  },
  {
    title: "Responsive Web Design",
    desc: "One layout that behaves correctly from a 360px phone to a wide desktop monitor.",
  },
  {
    title: "Flutter App Screens",
    desc: "Cross-platform mobile UI with Firebase-backed auth and state management.",
  },
  {
    title: "Dashboards & Data Viz",
    desc: "Recharts-powered analytics views — donut charts, trend lines, live filters.",
  },
  {
    title: "Design-to-Code",
    desc: "Turning Figma mockups into clean, componentized, reusable code.",
  },
  {
    title: "Bug Fixes & Reviews",
    desc: "Tracing down that one white-screen import error, and explaining why it happened.",
  },
];

export default function Services() {
  return (
    <section id="services" className="px-6 py-24 bg-paper">
      <div className="max-w-6xl mx-auto">
        <p className="font-mono text-xs text-teal tracking-wide mb-3">
          services
        </p>
        <h2 className="font-display text-4xl text-ink mb-14 max-w-xl">
          What I take on, week to week.
        </h2>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {services.map((s) => (
            <div
              key={s.title}
              className="group p-7 rounded-xl border border-line bg-white/40 hover:bg-ink hover:border-ink transition-colors duration-300"
            >
              <h3 className="font-body font-semibold text-ink group-hover:text-paper transition-colors mb-2">
                {s.title}
              </h3>
              <p className="font-body text-sm text-ink/60 group-hover:text-paper/70 transition-colors">
                {s.desc}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
