import Navbar from "./components/Navbar";
import Hero from "./components/Hero";
import About from "./components/About";
import Skills from "./components/Skills";
import Services from "./components/Services";
import Projects from "./components/Projects";
import Resume from "./components/Resume";
import Testimonials from "./components/Testimonials";
import FooterStub from "./components/FooterStub";

function App() {
  return (
    <div className="font-body bg-paper text-ink">
      <Navbar />
      <Hero />
      <About />
      <Skills />
      <Services />
      <Projects />
      <Resume />
      <Testimonials />
      <FooterStub />
    </div>
  );
}

export default App;
