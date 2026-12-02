import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronDown,
  CircleCheck,
  Command,
  Layers3,
  LockKeyhole,
  Mail,
  Menu,
  Mic2,
  Play,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Workflow,
  X,
  Zap,
} from "lucide-react";

type ModalKind = "access" | "privacy" | null;
type SubmissionState = "idle" | "loading" | "success" | "error";

const navigation = [
  { label: "Platform", href: "#features" },
  { label: "How it works", href: "#showcase" },
  { label: "Pricing", href: "#pricing" },
  { label: "FAQ", href: "#faq" },
];

const features = [
  {
    number: "01",
    icon: <Layers3 size={27} strokeWidth={1.5} />,
    title: "It gets the whole picture.",
    description:
      "Your plans, projects, and preferences finally make sense together. Less explaining yourself, more getting somewhere.",
  },
  {
    number: "02",
    icon: <Workflow size={27} strokeWidth={1.5} />,
    title: "It moves things forward.",
    description:
      "Turn a thought into an action. Matrix helps you plan, draft, organize, and automate the work between the work.",
  },
  {
    number: "03",
    icon: <Sparkles size={27} strokeWidth={1.5} />,
    title: "It feels like yours.",
    description:
      "An assistant that adapts to your rhythm, remembers what matters, and gets more useful the more you work together.",
  },
];

const scenarios = [
  {
    label: "Plan my week",
    prompt: "Plan my week around what matters most.",
    response: "Consider your week in motion.",
    description: "I brought your priorities and commitments into one clear plan.",
    tasks: [
      { title: "Reviewed your calendar", detail: "Found room around your commitments" },
      { title: "Protected focus time", detail: "Made space for your important work" },
      { title: "Outlined your priorities", detail: "A clear place to start each day" },
    ],
  },
  {
    label: "Catch me up",
    prompt: "Catch me up on what needs my attention.",
    response: "Here is what matters right now.",
    description: "The noise is out of the way. These are the things worth your time.",
    tasks: [
      { title: "Gathered the latest updates", detail: "The important conversations in one place" },
      { title: "Found what needs a reply", detail: "Nothing important slips through" },
      { title: "Made a short action list", detail: "Know exactly what comes next" },
    ],
  },
  {
    label: "Automate a task",
    prompt: "Help me follow up after today's meetings.",
    response: "The follow-ups are ready.",
    description: "I turned your meeting notes into thoughtful next steps.",
    tasks: [
      { title: "Pulled out key decisions", detail: "The details, without the digging" },
      { title: "Drafted your follow-ups", detail: "Personalized and ready to review" },
      { title: "Organized next steps", detail: "Everyone knows what happens next" },
    ],
  },
];

const benefits = [
  {
    number: "01",
    title: "Stay in your flow.",
    description:
      "Fewer tabs, fewer handoffs, fewer things pulling you out of the moment. Keep your energy for the work only you can do.",
  },
  {
    number: "02",
    title: "Get there faster.",
    description:
      "Go from a passing idea to meaningful progress without building the whole bridge yourself. Matrix helps close the gap.",
  },
  {
    number: "03",
    title: "Always be in control.",
    description:
      "Your goals lead the way. You decide what to connect, what to remember, and which actions get the green light.",
  },
];

const testimonials = [
  {
    quote:
      "It feels like having more room in my brain. The small things stop piling up, and I can actually focus on building.",
    name: "Alex R.",
    role: "Independent builder",
    initials: "AR",
  },
  {
    quote:
      "The idea of one assistant that understands the full context of my day? That's the kind of AI I've been waiting for.",
    name: "Jordan M.",
    role: "Product designer",
    initials: "JM",
  },
  {
    quote:
      "I don't need another place to organize my work. I need something that helps me move it forward. Matrix gets that.",
    name: "Sam K.",
    role: "Founder",
    initials: "SK",
  },
];

const faqs = [
  {
    question: "What is Matrix, exactly?",
    answer:
      "Matrix is a personal AI assistant designed to understand your context and help you take action. Think of it as one place to think things through, make a plan, and move work forward across your day.",
  },
  {
    question: "Can Matrix actually do things for me?",
    answer:
      "That is what we are building toward. Matrix is designed to help with planning, drafting, organizing, research, and repeatable workflows. You stay in charge of what gets done and what needs your approval.",
  },
  {
    question: "Which apps will it connect with?",
    answer:
      "Matrix is being designed around the everyday tools you already use. Specific integrations and availability will be announced as access rolls out.",
  },
  {
    question: "What about my privacy?",
    answer:
      "Control is a core part of the product vision. You should be able to choose what you connect and manage the information your assistant uses. More details will be shared before the full product launches.",
  },
  {
    question: "When can I get access?",
    answer:
      "Matrix is coming soon. Join the early access list to be among the first to hear about availability. The product experience on this page is an interactive preview.",
  },
];

function Logo({ onClick }: { onClick?: () => void }) {
  return (
    <a className="brand" href="#top" aria-label="Matrix home" onClick={onClick}>
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 40 40" fill="none">
          <path
            d="M4 30V10L14 22L20 14L26 22L36 10V30"
            stroke="currentColor"
            strokeWidth="3.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span className="brand-name">matrix<span>.</span></span>
    </a>
  );
}

function Reveal({
  children,
  className = "",
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      className={className}
      initial={reducedMotion ? false : { opacity: 0, y: 30 }}
      whileInView={reducedMotion ? undefined : { opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{ duration: 0.75, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

function SectionLabel({ children, light = false }: { children: ReactNode; light?: boolean }) {
  return (
    <div className={`section-label ${light ? "section-label-dark" : ""}`}>
      <span className="label-line" />
      {children}
    </div>
  );
}

export default function App() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeScenario, setActiveScenario] = useState<number | null>(0);
  const [previewInput, setPreviewInput] = useState("");
  const [customPrompt, setCustomPrompt] = useState("");
  const [yearly, setYearly] = useState(true);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [modal, setModal] = useState<ModalKind>(null);
  const [selectedPlan, setSelectedPlan] = useState("Early access");
  const [email, setEmail] = useState("");
  const [submissionState, setSubmissionState] = useState<SubmissionState>("idle");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const reducedMotion = useReducedMotion();
  const waitlistEndpoint = import.meta.env.VITE_WAITLIST_ENDPOINT as string | undefined;

  useEffect(() => {
    const updateScrolled = () => setScrolled(window.scrollY > 20);
    updateScrolled();
    window.addEventListener("scroll", updateScrolled, { passive: true });
    return () => window.removeEventListener("scroll", updateScrolled);
  }, []);

  useEffect(() => {
    document.body.style.overflow = mobileOpen ? "hidden" : "";
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    if (mobileOpen) window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [mobileOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (modal && !dialog.open) {
      dialog.showModal();
      if (modal === "access") requestAnimationFrame(() => emailRef.current?.focus());
    } else if (!modal && dialog.open) {
      dialog.close();
    }
  }, [modal]);

  const openAccess = (plan = "Early access") => {
    setSelectedPlan(plan);
    setSubmissionState("idle");
    setEmail("");
    setMobileOpen(false);
    setModal("access");
  };

  const submitInterest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!email.trim()) return;
    setSubmissionState("loading");

    try {
      if (waitlistEndpoint) {
        const response = await fetch(waitlistEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email.trim(), interest: selectedPlan }),
        });
        if (!response.ok) throw new Error("Signup request failed");
      } else {
        // Keep the preview usable without pretending a backend signup occurred.
        const stored = JSON.parse(localStorage.getItem("matrix-preview-interest") || "[]");
        const entries = Array.isArray(stored) ? stored : [];
        localStorage.setItem(
          "matrix-preview-interest",
          JSON.stringify([...entries, { email: email.trim(), interest: selectedPlan, savedAt: new Date().toISOString() }]),
        );
      }
      setSubmissionState("success");
    } catch {
      setSubmissionState("error");
    }
  };

  const submitPreview = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const prompt = previewInput.trim();
    if (!prompt) return;
    setCustomPrompt(prompt);
    setActiveScenario(null);
    setPreviewInput("");
  };

  const currentScenario = activeScenario === null
    ? {
        prompt: customPrompt,
        response: "That's a great place to start.",
        description: "Matrix is being built to turn requests like yours into real momentum.",
        tasks: [
          { title: "Understand the context", detail: "Connect the dots across your day" },
          { title: "Find the next steps", detail: "A plan that fits the way you work" },
          { title: "Put it in motion", detail: "Always with you in control" },
        ],
      }
    : scenarios[activeScenario];

  const heroStagger = {
    hidden: {},
    visible: { transition: { staggerChildren: 0.13, delayChildren: 0.16 } },
  };
  const heroItem = {
    hidden: { opacity: 0, y: 24 },
    visible: { opacity: 1, y: 0, transition: { duration: 0.85, ease: [0.22, 1, 0.36, 1] as [number, number, number, number] } },
  };

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>

      <header className={`site-header ${scrolled || mobileOpen ? "site-header-scrolled" : ""}`}>
        <div className="container nav-inner">
          <Logo onClick={() => setMobileOpen(false)} />

          <nav className="desktop-nav" aria-label="Main navigation">
            {navigation.map((item) => (
              <a key={item.label} href={item.href}>{item.label}</a>
            ))}
          </nav>

          <div className="nav-actions">
            <button className="nav-access" onClick={() => openAccess()}>
              Get early access <ArrowUpRight size={16} strokeWidth={1.8} aria-hidden="true" />
            </button>
            <button
              className="menu-button"
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileOpen}
              aria-controls="mobile-navigation"
              onClick={() => setMobileOpen((open) => !open)}
            >
              {mobileOpen ? <X size={24} /> : <Menu size={24} />}
            </button>
          </div>
        </div>

        <AnimatePresence>
          {mobileOpen && (
            <motion.nav
              id="mobile-navigation"
              className="mobile-nav"
              aria-label="Mobile navigation"
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.2 }}
            >
              {navigation.map((item) => (
                <a key={item.label} href={item.href} onClick={() => setMobileOpen(false)}>
                  {item.label}<ArrowUpRight size={18} aria-hidden="true" />
                </a>
              ))}
              <button onClick={() => openAccess()}>
                Get early access <ArrowUpRight size={18} aria-hidden="true" />
              </button>
            </motion.nav>
          )}
        </AnimatePresence>
      </header>

      <main id="main">
        <section className="hero" id="top" aria-labelledby="hero-title">
          <div className="hero-image" aria-hidden="true" />
          <div className="hero-shade" aria-hidden="true" />
          <div className="container hero-inner">
            <motion.div
              className="hero-copy"
              variants={heroStagger}
              initial={reducedMotion ? "visible" : "hidden"}
              animate="visible"
            >
              <motion.div variants={heroItem}>
                <SectionLabel>The next era of personal AI</SectionLabel>
              </motion.div>
              <motion.h1 className="hero-title" id="hero-title" variants={heroItem}>
                <span className="hero-brand-name">Matrix<span>.</span></span>
                <span className="hero-tagline">Your mind, amplified.</span>
              </motion.h1>
              <motion.p className="hero-description" variants={heroItem}>
                Meet the AI assistant that understands your world, takes action with you, and makes room for what matters most.
              </motion.p>
              <motion.div className="hero-actions" variants={heroItem}>
                <button className="button button-primary" onClick={() => openAccess()}>
                  Get early access <ArrowUpRight size={18} strokeWidth={2} aria-hidden="true" />
                </button>
                <a className="button-text" href="#showcase">
                  <span className="play-icon"><Play size={13} fill="currentColor" aria-hidden="true" /></span>
                  See Matrix in action
                </a>
              </motion.div>
            </motion.div>
          </div>
        </section>

        <section className="proof-section" aria-label="Designed for your everyday tools">
          <div className="container proof-inner">
            <p>Designed for the way<br />you already work</p>
            <div className="tool-logos" aria-label="Everyday tools">
              <span className="tool-logo tool-notion"><span className="notion-glyph">N</span> Notion</span>
              <span className="tool-logo tool-slack"><span className="slack-glyph">#</span> slack</span>
              <span className="tool-logo tool-linear"><span className="linear-glyph" /> Linear</span>
              <span className="tool-logo tool-google"><span className="google-glyph">G</span> Google</span>
              <span className="tool-logo tool-figma"><span className="figma-glyph">: :</span> Figma</span>
            </div>
          </div>
        </section>

        <section className="features-section section-padding" id="features" aria-labelledby="features-title">
          <div className="container">
            <Reveal className="section-heading section-heading-split">
              <div>
                <SectionLabel>01 / Meet your advantage</SectionLabel>
                <h2 id="features-title">Not just answers.<br /><span>Actual momentum.</span></h2>
              </div>
              <p>Most tools wait for instructions. Matrix understands what you're trying to do and helps make it happen.</p>
            </Reveal>

            <div className="feature-grid">
              {features.map((feature, index) => (
                <Reveal className="feature-item" key={feature.number} delay={index * 0.11}>
                  <div className="feature-top">
                    <span>{feature.number} /</span>
                    <span className="feature-icon" aria-hidden="true">{feature.icon}</span>
                  </div>
                  <h3>{feature.title}</h3>
                  <p>{feature.description}</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        <section className="showcase-section section-padding" id="showcase" aria-labelledby="showcase-title">
          <div className="container">
            <Reveal className="section-heading section-heading-split">
              <div>
                <SectionLabel light>02 / See it in action</SectionLabel>
                <h2 id="showcase-title">A thought in.<br /><span>Progress out.</span></h2>
              </div>
              <p>From "I should probably" to "already on it." See what happens when your assistant can do more than talk.</p>
            </Reveal>

            <Reveal className="showcase-content" delay={0.08}>
              <div className="demo-controls">
                <div className="demo-label"><span className="live-dot" /> INTERACTIVE PREVIEW</div>
                <div className="demo-tabs" role="group" aria-label="Choose a Matrix preview scenario">
                  {scenarios.map((scenario, index) => (
                    <button
                      key={scenario.label}
                      className={activeScenario === index ? "active" : ""}
                      aria-pressed={activeScenario === index}
                      onClick={() => setActiveScenario(index)}
                    >
                      {scenario.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="app-shell" aria-label="Interactive preview of the Matrix app">
                <div className="app-toolbar">
                  <div className="window-dots" aria-hidden="true"><span /><span /><span /></div>
                  <span className="toolbar-name">matrix / workspace</span>
                  <div className="toolbar-private"><LockKeyhole size={12} aria-hidden="true" /> PRIVATE SPACE</div>
                </div>
                <div className="app-body">
                  <aside className="app-sidebar" aria-label="Preview workspace navigation">
                    <div className="app-sidebar-brand"><span className="app-small-mark">M</span> matrix<span className="app-brand-dot">.</span></div>
                    <div className="sidebar-group-label">WORKSPACE</div>
                    <div className="sidebar-link selected"><Command size={17} aria-hidden="true" /> Today</div>
                    <div className="sidebar-link"><Workflow size={17} aria-hidden="true" /> Automations</div>
                    <div className="sidebar-link"><Layers3 size={17} aria-hidden="true" /> My space</div>
                    <div className="sidebar-group-label sidebar-group-second">YOUR TOOLS</div>
                    <div className="sidebar-link"><CalendarDays size={17} aria-hidden="true" /> Calendar</div>
                    <div className="sidebar-link"><Mail size={17} aria-hidden="true" /> Inbox</div>
                    <div className="sidebar-bottom">
                      <div className="sidebar-avatar">A</div>
                      <div><strong>Alex Morgan</strong><span>Personal workspace</span></div>
                      <Settings2 size={16} aria-hidden="true" />
                    </div>
                  </aside>

                  <div className="app-main">
                    <div className="app-main-top">
                      <span>Workspace <span className="breadcrumb-slash">/</span> Today</span>
                      <div className="app-top-actions"><Search size={17} aria-hidden="true" /><span className="app-status"><span /> All systems ready</span></div>
                    </div>
                    <div className="app-conversation">
                      <div className="app-welcome">
                        <div className="app-welcome-kicker">YOUR DAY, A LITTLE LIGHTER</div>
                        <h3>Good morning, Alex<span>.</span></h3>
                        <p>What's on your mind? Let's make it happen.</p>
                      </div>

                      <AnimatePresence mode="wait">
                        <motion.div
                          key={activeScenario === null ? `custom-${customPrompt}` : activeScenario}
                          className="conversation-example"
                          initial={reducedMotion ? false : { opacity: 0, y: 12 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={reducedMotion ? undefined : { opacity: 0, y: -8 }}
                          transition={{ duration: 0.28 }}
                        >
                          <div className="user-message">{currentScenario.prompt}</div>
                          <div className="assistant-response">
                            <div className="assistant-avatar"><Sparkles size={16} strokeWidth={1.8} aria-hidden="true" /></div>
                            <div className="assistant-response-content">
                              <div className="response-byline">MATRIX <span>JUST NOW</span></div>
                              <h4>{currentScenario.response}</h4>
                              <p>{currentScenario.description}</p>
                              <div className="response-tasks">
                                {currentScenario.tasks.map((task) => (
                                  <div className="response-task" key={task.title}>
                                    <CircleCheck size={17} strokeWidth={1.8} aria-hidden="true" />
                                    <div><strong>{task.title}</strong><span>{task.detail}</span></div>
                                    <span className="task-ready">Ready</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </motion.div>
                      </AnimatePresence>
                    </div>
                    <div className="app-composer-wrap">
                      <form className="app-composer" onSubmit={submitPreview}>
                        <input
                          type="text"
                          aria-label="Try a prompt in the Matrix preview"
                          placeholder="Ask Matrix anything..."
                          value={previewInput}
                          onChange={(event) => setPreviewInput(event.target.value)}
                          maxLength={180}
                        />
                        <Mic2 size={18} className="composer-mic" aria-hidden="true" />
                        <button type="submit" aria-label="Try this prompt"><ArrowUpRight size={18} aria-hidden="true" /></button>
                      </form>
                      <p>This is a preview of what's possible. The full experience is coming soon.</p>
                    </div>
                  </div>
                </div>
              </div>
            </Reveal>
          </div>
        </section>

        <section className="benefits-section section-padding" id="benefits" aria-labelledby="benefits-title">
          <div className="container benefits-layout">
            <Reveal className="benefits-intro">
              <SectionLabel>03 / The bigger picture</SectionLabel>
              <h2 id="benefits-title">More space<br />for the <em>good stuff.</em></h2>
              <p>Technology should give you more of yourself back. That's the point of Matrix.</p>
              <div className="benefit-ambient" aria-hidden="true"><span /><span /><span /></div>
            </Reveal>
            <div className="benefit-list">
              {benefits.map((benefit, index) => (
                <Reveal className="benefit-row" key={benefit.number} delay={index * 0.08}>
                  <span className="benefit-number">{benefit.number}</span>
                  <div><h3>{benefit.title}</h3><p>{benefit.description}</p></div>
                  <ArrowUpRight size={20} className="benefit-arrow" aria-hidden="true" />
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        <section className="testimonials-section section-padding" id="stories" aria-labelledby="stories-title">
          <div className="container">
            <Reveal className="section-heading section-heading-split">
              <div>
                <SectionLabel>04 / The feeling</SectionLabel>
                <h2 id="stories-title">A better way to<br /><span>get through the day.</span></h2>
              </div>
              <p>A glimpse at why a more thoughtful kind of assistant matters to the people building what's next.</p>
            </Reveal>
            <div className="testimonial-grid">
              {testimonials.map((testimonial, index) => (
                <Reveal className="testimonial" key={testimonial.name} delay={index * 0.1}>
                  <span className="quote-symbol" aria-hidden="true">"</span>
                  <blockquote>{testimonial.quote}</blockquote>
                  <div className="testimonial-person">
                    <span className="person-avatar">{testimonial.initials}</span>
                    <span><strong>{testimonial.name}</strong><small>{testimonial.role}</small></span>
                  </div>
                </Reveal>
              ))}
            </div>
            <p className="testimonial-note">Illustrative perspectives for the Matrix preview.</p>
          </div>
        </section>

        <section className="pricing-section section-padding" id="pricing" aria-labelledby="pricing-title">
          <div className="container">
            <Reveal className="pricing-heading">
              <div>
                <SectionLabel light>05 / Simple by design</SectionLabel>
                <h2 id="pricing-title">Big potential.<br /><span>Simple plans.</span></h2>
                <p>Start with curiosity. Go further whenever you're ready.</p>
              </div>
              <div className="billing-switch" role="group" aria-label="Billing frequency">
                <button className={!yearly ? "selected" : ""} aria-pressed={!yearly} onClick={() => setYearly(false)}>Monthly</button>
                <button className={yearly ? "selected" : ""} aria-pressed={yearly} onClick={() => setYearly(true)}>Yearly <span>Save 20%</span></button>
              </div>
            </Reveal>

            <div className="pricing-grid">
              <Reveal className="price-plan free-plan">
                <div className="plan-top"><div><h3>Free</h3><p>A first step into a smarter day.</p></div><span className="plan-icon"><Zap size={21} strokeWidth={1.5} aria-hidden="true" /></span></div>
                <div className="plan-price"><strong>$0</strong><span>/ month</span></div>
                <p className="plan-billing">Free to explore, always.</p>
                <div className="plan-divider" />
                <p className="plan-includes">THE ESSENTIALS</p>
                <ul>
                  <li><Check size={17} aria-hidden="true" /> Everyday AI conversations</li>
                  <li><Check size={17} aria-hidden="true" /> A simple space to plan and create</li>
                  <li><Check size={17} aria-hidden="true" /> Starter-level task assistance</li>
                  <li><Check size={17} aria-hidden="true" /> Access on web</li>
                </ul>
                <button className="plan-button free-button" onClick={() => openAccess("Free plan")}>Get early access <ArrowUpRight size={18} aria-hidden="true" /></button>
              </Reveal>

              <Reveal className="price-plan pro-plan" delay={0.1}>
                <div className="plan-top"><div><div className="plan-heading-line"><h3>Pro</h3><span>FOR YOUR FULL POTENTIAL</span></div><p>For the people ready to do more.</p></div><span className="plan-icon"><Sparkles size={21} strokeWidth={1.5} aria-hidden="true" /></span></div>
                <div className="plan-price"><strong>${yearly ? "19" : "24"}</strong><span>/ month</span></div>
                <p className="plan-billing">{yearly ? "Billed $228 annually. Cancel anytime." : "Billed monthly. Cancel anytime."}</p>
                <div className="plan-divider" />
                <p className="plan-includes">EVERYTHING IN FREE, PLUS</p>
                <ul>
                  <li><Check size={17} aria-hidden="true" /> More room to think and create</li>
                  <li><Check size={17} aria-hidden="true" /> Advanced workflows and automations</li>
                  <li><Check size={17} aria-hidden="true" /> Connected context across your tools</li>
                  <li><Check size={17} aria-hidden="true" /> A more personalized assistant</li>
                </ul>
                <button className="plan-button pro-button" onClick={() => openAccess("Pro plan")}>Get Pro access <ArrowUpRight size={18} aria-hidden="true" /></button>
              </Reveal>
            </div>
            <p className="pricing-footnote">Launch-preview pricing. Features and availability may change as Matrix rolls out.</p>
          </div>
        </section>

        <section className="faq-section section-padding" id="faq" aria-labelledby="faq-title">
          <div className="container faq-layout">
            <Reveal className="faq-intro">
              <SectionLabel>06 / Good to know</SectionLabel>
              <h2 id="faq-title">Curious?<br /><span>We get it.</span></h2>
              <p>A few answers about where Matrix is headed and how to be part of it.</p>
              <button className="faq-contact" onClick={() => openAccess()}>Still interested? Get early access <ArrowUpRight size={17} aria-hidden="true" /></button>
            </Reveal>
            <div className="faq-list">
              {faqs.map((faq, index) => (
                <Reveal className="faq-item" key={faq.question} delay={index * 0.05}>
                  <h3>
                    <button
                      id={`faq-question-${index}`}
                      aria-expanded={openFaq === index}
                      aria-controls={`faq-answer-${index}`}
                      onClick={() => setOpenFaq(openFaq === index ? null : index)}
                    >
                      <span>{faq.question}</span>
                      <ChevronDown size={20} className={openFaq === index ? "rotated" : ""} aria-hidden="true" />
                    </button>
                  </h3>
                  <AnimatePresence initial={false}>
                    {openFaq === index && (
                      <motion.div
                        id={`faq-answer-${index}`}
                        role="region"
                        aria-labelledby={`faq-question-${index}`}
                        className="faq-answer"
                        initial={reducedMotion ? false : { height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={reducedMotion ? undefined : { height: 0, opacity: 0 }}
                        transition={{ duration: 0.28, ease: "easeOut" }}
                      >
                        <p>{faq.answer}</p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        <section className="closing-section" aria-labelledby="closing-title">
          <div className="closing-orbit" aria-hidden="true"><span /><span /></div>
          <div className="container closing-inner">
            <Reveal>
              <SectionLabel>Your next chapter starts here</SectionLabel>
              <h2 id="closing-title">Think bigger.<br /><span>Let Matrix handle the rest.</span></h2>
              <p>Be first in line for a more intelligent way to work, create, and live.</p>
              <button className="button button-primary" onClick={() => openAccess()}>
                Get early access <ArrowUpRight size={18} aria-hidden="true" />
              </button>
            </Reveal>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="container footer-main">
          <div className="footer-brand-block">
            <Logo />
            <p>Intelligence that makes<br />room for more.</p>
          </div>
          <div className="footer-links"><h3>Explore</h3><a href="#features">Platform</a><a href="#showcase">How it works</a><a href="#benefits">Why Matrix</a></div>
          <div className="footer-links"><h3>Discover</h3><a href="#stories">Perspectives</a><a href="#pricing">Pricing</a><a href="#faq">FAQ</a></div>
          <div className="footer-links"><h3>Stay close</h3><button onClick={() => openAccess()}>Get early access</button><button onClick={() => setModal("privacy")}>Privacy note</button><a href="#top">Back to top <ArrowUpRight size={13} aria-hidden="true" /></a></div>
        </div>
        <div className="container footer-bottom"><span>&copy; {new Date().getFullYear()} Matrix. Made for what comes next.</span><span>Think beyond the ordinary.</span></div>
      </footer>

      <dialog
        className="site-dialog"
        ref={dialogRef}
        onClose={() => setModal(null)}
        onClick={(event) => {
          if (event.target === dialogRef.current) setModal(null);
        }}
        aria-labelledby="dialog-title"
      >
        <button className="dialog-close" aria-label="Close dialog" onClick={() => setModal(null)}><X size={21} /></button>
        {modal === "privacy" ? (
          <div className="dialog-content privacy-content">
            <span className="dialog-symbol"><ShieldCheck size={23} aria-hidden="true" /></span>
            <span className="dialog-kicker">YOUR SPACE, YOUR CHOICE</span>
            <h2 id="dialog-title">A note on privacy.</h2>
            <p>This site is a preview of Matrix. It does not track your activity or connect to your personal tools.</p>
            <p>If no live signup endpoint has been configured, submitting the early access form saves your email only in this browser's local storage. It is not sent to Matrix or added to a mailing list. You can clear it with your browser's site data.</p>
            <button className="button button-primary dialog-done" onClick={() => setModal(null)}>Got it <ArrowRight size={17} aria-hidden="true" /></button>
          </div>
        ) : modal === "access" ? (
          <div className="dialog-content">
            {submissionState === "success" ? (
              <>
                <span className="dialog-symbol success-symbol"><Check size={25} aria-hidden="true" /></span>
                <span className="dialog-kicker">THANKS FOR JOINING US</span>
                <h2 id="dialog-title">You're one step closer.</h2>
                <p>{waitlistEndpoint ? "Your request is in. Keep an eye on your inbox for news about Matrix." : "Your interest is saved in this browser preview. A live signup connection is needed to receive launch updates."}</p>
                <button className="button button-primary dialog-done" onClick={() => setModal(null)}>Back to Matrix <ArrowRight size={17} aria-hidden="true" /></button>
              </>
            ) : (
              <>
                <span className="dialog-symbol"><Sparkles size={23} aria-hidden="true" /></span>
                <span className="dialog-kicker">THE FUTURE IS CLOSER</span>
                <h2 id="dialog-title">Be first to meet Matrix.</h2>
                <p>Leave your email to register your interest in {selectedPlan === "Early access" ? "early access" : `the ${selectedPlan.toLowerCase()}`}.</p>
                <form onSubmit={submitInterest} className="access-form">
                  <label htmlFor="access-email">Your email address</label>
                  <div className="email-input-wrap"><Mail size={19} aria-hidden="true" /><input ref={emailRef} id="access-email" type="email" autoComplete="email" placeholder="you@example.com" required value={email} onChange={(event) => setEmail(event.target.value)} /></div>
                  {submissionState === "error" && <p className="form-error" role="alert">We couldn't save that right now. Please try again.</p>}
                  <button className="button button-primary form-submit" type="submit" disabled={submissionState === "loading"}>
                    {submissionState === "loading" ? "Saving..." : "Register interest"} <Send size={17} aria-hidden="true" />
                  </button>
                </form>
                <p className="dialog-fineprint">{waitlistEndpoint ? "Only product updates. No noise." : "Preview mode: this saves on your device only, not to a live waitlist."}</p>
              </>
            )}
          </div>
        ) : null}
      </dialog>
    </>
  );
}
