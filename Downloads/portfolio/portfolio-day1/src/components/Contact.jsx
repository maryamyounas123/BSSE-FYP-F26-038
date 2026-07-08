import { useState } from "react";
import Reveal from "./Reveal";

export default function Contact() {
  const [submitted, setSubmitted] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", message: "" });

  const handleChange = (e) =>
    setForm({ ...form, [e.target.name]: e.target.value });

  const handleSubmit = (e) => {
    e.preventDefault();
    // UI-only for now — hook this up to a form service (e.g. Formspree) later.
    setSubmitted(true);
  };

  return (
    <section id="contact" className="px-6 py-24 bg-paper">
      <div className="max-w-6xl mx-auto grid md:grid-cols-[0.8fr,1.2fr] gap-16">
        <Reveal>
          <p className="font-mono text-xs text-teal tracking-wide mb-3">
            contact
          </p>
          <h2 className="font-display text-4xl text-ink mb-6">
            Have a project in mind? Let's talk.
          </h2>
          <p className="font-body text-ink/60 mb-10 max-w-sm">
            Open to frontend and Flutter freelance work, internship
            opportunities, and collaborations. I usually reply within a day.
          </p>

          <ul className="space-y-4 font-body text-sm">
            <li className="flex items-center gap-3">
              <span className="font-mono text-teal">@</span>
              <a
                href="mailto:emank9068@gmail.com"
                className="text-ink/80 hover:text-teal transition-colors"
              >
                emank9068@gmail.com
              </a>
            </li>
            <li className="flex items-center gap-3">
              <span className="font-mono text-teal">#</span>
              <a
                href="tel:+923239012538"
                className="text-ink/80 hover:text-teal transition-colors"
              >
                +92 323 9012538
              </a>
            </li>
            <li className="flex items-center gap-3">
              <span className="font-mono text-teal">~</span>
              <span className="text-ink/80">Shalimar, Lahore, Pakistan</span>
            </li>
          </ul>
        </Reveal>

        <Reveal delay={100}>
          <form
            onSubmit={handleSubmit}
            className="rounded-xl border border-line bg-white/40 p-8 space-y-5"
          >
            <div className="grid sm:grid-cols-2 gap-5">
              <div>
                <label
                  htmlFor="name"
                  className="font-mono text-xs text-ink/50 block mb-2"
                >
                  name
                </label>
                <input
                  id="name"
                  name="name"
                  type="text"
                  required
                  value={form.name}
                  onChange={handleChange}
                  placeholder="Your name"
                  className="w-full bg-transparent border-b border-line focus:border-teal outline-none py-2 font-body text-sm text-ink placeholder:text-ink/30 transition-colors"
                />
              </div>
              <div>
                <label
                  htmlFor="email"
                  className="font-mono text-xs text-ink/50 block mb-2"
                >
                  email
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  value={form.email}
                  onChange={handleChange}
                  placeholder="you@email.com"
                  className="w-full bg-transparent border-b border-line focus:border-teal outline-none py-2 font-body text-sm text-ink placeholder:text-ink/30 transition-colors"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="message"
                className="font-mono text-xs text-ink/50 block mb-2"
              >
                message
              </label>
              <textarea
                id="message"
                name="message"
                rows={4}
                required
                value={form.message}
                onChange={handleChange}
                placeholder="Tell me about your project..."
                className="w-full bg-transparent border-b border-line focus:border-teal outline-none py-2 font-body text-sm text-ink placeholder:text-ink/30 transition-colors resize-none"
              />
            </div>

            <button
              type="submit"
              className="font-body font-medium bg-ink text-paper px-6 py-3 rounded-full hover:bg-teal transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-signal"
            >
              {submitted ? "Message noted ✓" : "Send message"}
            </button>
            {submitted && (
              <p className="font-mono text-xs text-teal">
                UI-only for now — connect a form service to receive real
                messages.
              </p>
            )}
          </form>
        </Reveal>
      </div>
    </section>
  );
}
