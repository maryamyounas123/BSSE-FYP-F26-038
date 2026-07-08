import Navbar from "./components/Navbar";
import Hero from "./components/Hero";
import About from "./components/About";
import Skills from "./components/Skills";
import Services from "./components/Services";
import Projects from "./components/Projects";
import Resume from "./components/Resume";
import Testimonials from "./components/Testimonials";
import Contact from "./components/Contact";
import Footer from "./components/Footer";
import Reveal from "./components/Reveal";

function App() {
  return (
    <div className="font-body bg-paper text-ink overflow-x-hidden">
      <Navbar />
      <Hero />
      <Reveal><About /></Reveal>
      <Reveal><Skills /></Reveal>
      <Reveal><Services /></Reveal>
      <Reveal><Projects /></Reveal>
      <Reveal><Resume /></Reveal>
      <Reveal><Testimonials /></Reveal>
      <Contact />
      <Footer />
    </div>
  );
}

export default App;
