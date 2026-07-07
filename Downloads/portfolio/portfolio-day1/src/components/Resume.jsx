const education = [
  {
    school: "Superior University, Lahore",
    detail: "Bachelor of Software Engineering — 7th semester, 3.65 CGPA",
    year: "2023 – 2027",
  },
  {
    school: "Government College for Women, Lahore",
    detail: "FSc Pre-Engineering",
    year: "2023",
  },
  {
    school: "Allied School, Lahore",
    detail: "Science",
    year: "2021",
  },
];

const experience = [
  {
    role: "Frontend Developer Intern — Teyzix Core",
    detail:
      "Building and maintaining responsive UI components with HTML, CSS, Tailwind CSS, and Next.js.",
    year: "June 2026 – Present",
  },
  {
    role: "Web Developer Intern — Softgrid",
    detail:
      "Developing web applications and user-friendly interfaces with HTML, CSS, and JavaScript.",
    year: "June 2026 – Present",
  },
];

export default function Resume() {
  return (
    <section id="resume" className="px-6 py-24 bg-ink text-paper">
      <div className="max-w-6xl mx-auto">
        <div className="flex flex-wrap items-end justify-between gap-6 mb-14">
          <div>
            <p className="font-mono text-xs text-signal tracking-wide mb-3">
              resume
            </p>
            <h2 className="font-display text-4xl max-w-xl">
              Education & experience, in short.
            </h2>
          </div>
          <a
            href="/Eman-Sajid-CV.pdf"
            download="Eman-Sajid-CV.pdf"
            className="inline-flex items-center gap-2 font-mono text-xs bg-signal text-ink px-5 py-3 rounded-full hover:bg-teal hover:text-paper transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-paper"
          >
            ↓ download_cv.pdf
          </a>
        </div>

        <div className="grid md:grid-cols-2 gap-14">
          <div>
            <h3 className="font-body font-semibold text-sm text-white/50 uppercase tracking-wide mb-6">
              Education
            </h3>
            <div className="space-y-6">
              {education.map((e) => (
                <div
                  key={e.school}
                  className="pb-6 border-b border-white/10 last:border-none last:pb-0"
                >
                  <p className="font-mono text-xs text-teal mb-1">{e.year}</p>
                  <p className="font-body font-semibold text-paper">
                    {e.school}
                  </p>
                  <p className="font-body text-sm text-paper/60">
                    {e.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="font-body font-semibold text-sm text-white/50 uppercase tracking-wide mb-6">
              Experience
            </h3>
            <div className="space-y-6">
              {experience.map((e) => (
                <div
                  key={e.role}
                  className="pb-6 border-b border-white/10 last:border-none last:pb-0"
                >
                  <p className="font-mono text-xs text-teal mb-1">{e.year}</p>
                  <p className="font-body font-semibold text-paper">
                    {e.role}
                  </p>
                  <p className="font-body text-sm text-paper/60">
                    {e.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
