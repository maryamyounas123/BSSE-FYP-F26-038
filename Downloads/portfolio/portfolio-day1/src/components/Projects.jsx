const projects = [
  {
    title: "FlowSync",
    desc: "SaaS landing page, multi-step onboarding portal, and dashboard preview built with React and Framer Motion.",
    tags: ["React", "Tailwind", "Framer Motion"],
  },
  {
    title: "NexaCRM",
    desc: "A multi-day CRM dashboard project with client records, pipelines, and Recharts-powered analytics.",
    tags: ["React", "Recharts", "Vite"],
  },
  {
    title: "Saveur",
    desc: "A five-page dark-gold restaurant website with a reservation flow, built in vanilla HTML, CSS, and JS.",
    tags: ["HTML", "CSS", "JavaScript"],
  },
  {
    title: "Pocket Sign",
    desc: "A Flutter app for learning ASL/PSL sign language, with quizzes, badges, and a live translator screen.",
    tags: ["Flutter", "Firebase", "Provider"],
  },
  {
    title: "BI Dashboard",
    desc: "A React + TypeScript analytics dashboard with animated donut charts and trend visualizations.",
    tags: ["React", "TypeScript", "Recharts"],
  },
  {
    title: "Marketplace Frontend",
    desc: "A freelance marketplace UI with search, filters, and multi-page routing for browsing services.",
    tags: ["React", "React Router"],
  },
  {
    title: "Personal Portfolio v1",
    desc: "A mobile-first, accessible portfolio built with container queries and Popover API navigation.",
    tags: ["HTML", "CSS", "Accessibility"],
  },
];

export default function Projects() {
  return (
    <section id="projects" className="px-6 py-24 bg-paper">
      <div className="max-w-6xl mx-auto">
        <p className="font-mono text-xs text-teal tracking-wide mb-3">
          projects
        </p>
        <h2 className="font-display text-4xl text-ink mb-4 max-w-xl">
          A few things I've shipped recently.
        </h2>
        <p className="font-body text-ink/60 max-w-lg mb-14">
          Placeholder write-ups for now — case studies and live links are
          being added as each project wraps up.
        </p>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {projects.map((p, i) => (
            <div
              key={p.title}
              className="group rounded-xl border border-line overflow-hidden bg-white/40 hover:shadow-[0_20px_40px_-25px_rgba(18,33,59,0.35)] transition-shadow"
            >
              <div className="h-32 bg-ink/5 flex items-center justify-center border-b border-line relative overflow-hidden">
                <span className="font-mono text-xs text-ink/30">
                  0{i + 1}
                </span>
                <span className="font-display text-2xl text-ink/20 absolute right-4 bottom-2">
                  {p.title.slice(0, 2).toUpperCase()}
                </span>
              </div>
              <div className="p-6">
                <h3 className="font-body font-semibold text-ink mb-2">
                  {p.title}
                </h3>
                <p className="font-body text-sm text-ink/60 mb-4">{p.desc}</p>
                <div className="flex flex-wrap gap-2 mb-4">
                  {p.tags.map((t) => (
                    <span
                      key={t}
                      className="font-mono text-[11px] text-teal bg-teal/10 px-2 py-1 rounded-full"
                    >
                      {t}
                    </span>
                  ))}
                </div>
                <a
                  href="#"
                  onClick={(e) => e.preventDefault()}
                  className="font-mono text-xs text-ink/50 hover:text-teal transition-colors"
                >
                  view case study →
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
