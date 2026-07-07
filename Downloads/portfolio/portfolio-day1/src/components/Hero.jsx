import { useEffect, useState } from "react";

const fullLine = `role: "Frontend Developer & CS Student",`;

export default function Hero() {
  const [typed, setTyped] = useState("");

  useEffect(() => {
    let i = 0;
    const id = setInterval(() => {
      i++;
      setTyped(fullLine.slice(0, i));
      if (i >= fullLine.length) clearInterval(id);
    }, 35);
    return () => clearInterval(id);
  }, []);

  return (
    <section
      id="home"
      className="relative min-h-screen flex items-center pt-28 pb-16 px-6 overflow-hidden"
    >
      {/* subtle grid backdrop referencing dev/editor world */}
      <div
        className="absolute inset-0 opacity-[0.05] pointer-events-none"
        style={{
          backgroundImage:
            "linear-gradient(#12213B 1px, transparent 1px), linear-gradient(90deg, #12213B 1px, transparent 1px)",
          backgroundSize: "44px 44px",
        }}
      />

      <div className="relative max-w-6xl mx-auto grid md:grid-cols-2 gap-14 items-center w-full">
        {/* Left: thesis copy */}
        <div>
          <p className="font-mono text-xs text-teal tracking-wide mb-4">
            // portfolio.jsx — building since 2023
          </p>
          <h1 className="font-display text-5xl sm:text-6xl leading-[1.05] text-ink mb-6">
            Eman Sajid builds
            <span className="italic text-teal"> interfaces</span> that feel
            considered.
          </h1>
          <p className="font-body text-ink/70 text-lg max-w-md mb-8">
            Software engineering student and frontend developer, currently
            interning across three teams and shipping React, Flutter, and
            dashboard work every week.
          </p>
          <div className="flex flex-wrap gap-4">
            <a
              href="#services"
              className="font-body font-medium bg-ink text-paper px-6 py-3 rounded-full hover:bg-teal transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-signal"
            >
              What I do
            </a>
            <a
              href="#about"
              className="font-body font-medium border border-ink/20 text-ink px-6 py-3 rounded-full hover:border-ink transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
            >
              About me
            </a>
          </div>
        </div>

        {/* Right: signature editor-window element */}
        <div className="rounded-xl border border-line shadow-[0_20px_60px_-30px_rgba(18,33,59,0.4)] bg-ink overflow-hidden">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-white/10">
            <span className="w-3 h-3 rounded-full bg-[#FF5F57]" />
            <span className="w-3 h-3 rounded-full bg-[#FEBC2E]" />
            <span className="w-3 h-3 rounded-full bg-[#28C840]" />
            <span className="ml-3 font-mono text-xs text-white/40">
              profile.js
            </span>
          </div>
          <div className="p-6 font-mono text-sm leading-7 text-white/90">
            <p>
              <span className="text-teal">const</span> developer = &#123;
            </p>
            <p className="pl-4">
              name: <span className="text-signal">"Eman Sajid"</span>,
            </p>
            <p className="pl-4">
              {typed}
              <span className="inline-block w-[2px] h-4 bg-signal align-middle ml-0.5 animate-pulse" />
            </p>
            <p className="pl-4">
              stack: [<span className="text-signal">"React"</span>,{" "}
              <span className="text-signal">"Flutter"</span>,{" "}
              <span className="text-signal">"Tailwind"</span>],
            </p>
            <p className="pl-4">
              currentlyAt:{" "}
              <span className="text-signal">"Teyzix Core"</span>,
            </p>
            <p className="pl-4">
              status:{" "}
              <span className="text-signal">"shipping today"</span>,
            </p>
            <p>&#125;;</p>
          </div>
        </div>
      </div>
    </section>
  );
}
