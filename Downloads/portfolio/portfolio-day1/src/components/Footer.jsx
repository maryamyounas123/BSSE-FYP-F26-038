const socials = [
  { label: "GitHub", href: "https://github.com/Emansajid" },
  {
    label: "LinkedIn",
    href: "https://www.linkedin.com/in/eman-sajid-605390331/",
  },
  { label: "Email", href: "mailto:emank9068@gmail.com" },
];

const links = [
  { label: "Home", href: "#home" },
  { label: "About", href: "#about" },
  { label: "Projects", href: "#projects" },
  { label: "Contact", href: "#contact" },
];

export default function Footer() {
  return (
    <footer className="bg-ink text-paper px-6 pt-16 pb-8">
      <div className="max-w-6xl mx-auto">
        <div className="grid sm:grid-cols-[1.3fr,1fr,1fr] gap-10 pb-10 border-b border-white/10">
          <div>
            <p className="font-display text-2xl mb-3">
              eman<span className="text-teal">.</span>sajid
            </p>
            <p className="font-body text-sm text-paper/60 max-w-xs">
              Frontend developer & software engineering student, building
              considered interfaces one section at a time.
            </p>
          </div>

          <div>
            <h4 className="font-mono text-xs text-white/40 uppercase tracking-wide mb-4">
              Navigate
            </h4>
            <ul className="space-y-2">
              {links.map((l) => (
                <li key={l.href}>
                  <a
                    href={l.href}
                    className="font-body text-sm text-paper/70 hover:text-signal transition-colors"
                  >
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h4 className="font-mono text-xs text-white/40 uppercase tracking-wide mb-4">
              Elsewhere
            </h4>
            <ul className="space-y-2">
              {socials.map((s) => (
                <li key={s.label}>
                  <a
                    href={s.href}
                    target={s.href.startsWith("http") ? "_blank" : undefined}
                    rel={
                      s.href.startsWith("http")
                        ? "noopener noreferrer"
                        : undefined
                    }
                    className="font-body text-sm text-paper/70 hover:text-signal transition-colors"
                  >
                    {s.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-6">
          <p className="font-mono text-xs text-paper/40">
            © {new Date().getFullYear()} Eman Sajid. Built with React &
            Tailwind.
          </p>
          <a
            href="#home"
            className="font-mono text-xs text-paper/40 hover:text-signal transition-colors"
          >
            back to top ↑
          </a>
        </div>
      </div>
    </footer>
  );
}
