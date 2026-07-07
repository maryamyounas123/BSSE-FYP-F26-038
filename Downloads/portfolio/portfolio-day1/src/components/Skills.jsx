const groups = [
  {
    title: "Frontend",
    items: ["React", "Vite", "Tailwind CSS", "JavaScript (ES6+)", "HTML5 & CSS3"],
  },
  {
    title: "Mobile",
    items: ["Flutter", "Dart", "Firebase Auth", "Provider (MVC)"],
  },
  {
    title: "Motion & data",
    items: ["Framer Motion", "Recharts", "Responsive layout"],
  },
  {
    title: "Tooling",
    items: ["Git & GitHub", "Vercel deploys", "Figma handoff"],
  },
];

export default function Skills() {
  return (
    <section id="skills" className="px-6 py-24 bg-ink text-paper">
      <div className="max-w-6xl mx-auto">
        <p className="font-mono text-xs text-signal tracking-wide mb-3">
          skills
        </p>
        <h2 className="font-display text-4xl mb-14 max-w-xl">
          The toolkit behind every section on this page.
        </h2>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-12">
          {groups.map((g) => (
            <div key={g.title}>
              <h3 className="font-body font-semibold text-sm text-white/50 uppercase tracking-wide mb-4">
                {g.title}
              </h3>
              <ul className="space-y-2.5">
                {g.items.map((item) => (
                  <li key={item} className="font-body text-sm text-paper/90">
                    <span className="text-teal font-mono mr-2">&gt;</span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
