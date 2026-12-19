"use client";

import { ArrowRight, Bot, CalendarDays, Check, Link2, MessagesSquare, PenLine, ShieldCheck, Sparkles, Globe } from "lucide-react";
import { channels, names, type Channel } from "../lib/channels";
import { Brand, Icon, ThemeToggle } from "./art";
import { PolicyLinks } from "./policy-links";
import { Button } from "@/components/ui/button";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";

type Start = (event: React.MouseEvent<HTMLButtonElement>) => void;

// Fan of example posts in the hero: x offset (px), rotation (deg), drop (px).
const fan: { channel: Channel; handle: string; text: string; media?: string; time: string; x: number; r: number; y: number }[] = [
  { channel: "x", handle: "@mira.builds", text: "Shipped the new onboarding today. 3 screens → 1. Signups up already.", time: "Mon 9:00", x: -330, r: -11, y: 38 },
  { channel: "linkedin", handle: "Mira Patel", text: "What we learned from our first launch", media: "linear-gradient(135deg,#ffd6a5,#ff7a45)", time: "Tue 11:30", x: -220, r: -7, y: 14 },
  { channel: "instagram", handle: "@studio.mira", text: "A first look at the new collection", media: "linear-gradient(150deg,#ff8a4c,#d73412 60%,#7a1d08)", time: "Wed 6:00", x: -110, r: -3, y: 2 },
  { channel: "threads", handle: "@mira.builds", text: "Which color should we bring back? Wrong answers only.", time: "Wed 2:00", x: 0, r: 0, y: 0 },
  { channel: "youtube", handle: "Mira Builds", text: "How I plan a month of posts in one hour", media: "linear-gradient(160deg,#1d1c1a,#5a3b2e)", time: "Thu 5:00", x: 110, r: 3, y: 2 },
  { channel: "bluesky", handle: "@mira.bsky.social", text: "Early access opens tonight. Comment “link” and I’ll send it over.", time: "Fri 7:30", x: 220, r: 7, y: 14 },
  { channel: "telegram", handle: "Mira’s channel", text: "Behind the scenes: the launch checklist we actually used.", media: "linear-gradient(135deg,#fde2cf,#f6b38a)", time: "Sat 10:00", x: 330, r: 11, y: 38 },
];

const schedule = [
  ["instagram", "A first look at the new collection", "Reel", "9:00 AM"],
  ["linkedin", "What we learned from our first launch", "Text", "11:30 AM"],
  ["threads", "Which color should we bring back?", "Image", "2:00 PM"],
  ["x", "Early access opens tonight", "Text", "6:30 PM"],
] as const;

const problems = [
  "You copy the same caption into eight apps, each with its own character limit.",
  "A comment asks for “the link”, and you see it three days later.",
  "You use AI to write the post, then paste it in by hand anyway.",
];

const features = [
  [CalendarDays, "A planner for every channel", "See your week at a glance. Each post is checked against its platform’s limits before it’s scheduled."],
  [Bot, "Agents that do the busywork", "Connect Claude or any MCP agent. It drafts and schedules for you, and you approve what goes live."],
  [MessagesSquare, "Replies that send themselves", "Someone comments a keyword on your Reel, and they get a public reply and a DM with your link."],
  [ShieldCheck, "Private until you say go", "Drafts stay private and reply rules stay off until you turn them on."],
  [Globe, "Your accounts, your time zone", "Connect several profiles per platform. Posts go out at the local time you picked."],
] as const;

const steps = [
  [Link2, "Connect your accounts", "Sign in and link your profiles in one click each."],
  [PenLine, "Write or delegate", "Draft posts yourself or let your agent do it."],
  [CalendarDays, "Schedule and relax", "Postdock publishes on time and answers comments while you’re away."],
] as const;

// ponytail: placeholder account and post limits ("—") until billing exists.
const plans = [
  { name: "Free", price: "$0", for: "Trying it out", cta: "Start free", items: ["— connected accounts", "— scheduled posts a month", "Agent (MCP) access"] },
  { name: "Pro", price: "$12", for: "Creators who post daily", cta: "Go Pro", popular: true, items: ["— connected accounts", "Unlimited scheduled posts", "Agent (MCP) access", "Instagram auto-replies"] },
  { name: "Max", price: "$29", for: "Brands and agencies", cta: "Go Max", items: ["— connected accounts", "Unlimited scheduled posts", "Agent (MCP) access", "Instagram auto-replies"] },
];

const faq = [
  ["Which platforms can I post to?", "Instagram, LinkedIn, X, Threads, Bluesky, YouTube, Reddit and Telegram."],
  ["Can I connect multiple accounts?", "Yes. Pick the destination for each post. Each Telegram chat counts as its own destination."],
  ["Will an agent post without asking me?", "Only if you allow it. Drafts stay private until you schedule them, and you control what each agent can do."],
  ["Which agents work with Postdock?", "Any assistant that supports MCP, including Claude. Sign in and open MCP server to connect one."],
  ["Which comments trigger auto-replies?", "New top-level Instagram comments that match a keyword in a rule you’ve turned on. You can limit a rule to a single post or Reel."],
  ["What time zone are posts scheduled in?", "Yours. The planner shows everything in local time."],
];

function Eyebrow({ icon: I, children }: { icon: React.ElementType; children: React.ReactNode }) {
  return (
    <p className="mb-4 flex items-center gap-2 font-mono text-xs tracking-wider text-muted-foreground uppercase">
      <I className="size-4" />
      {children}
    </p>
  );
}

function Tag({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className={"absolute z-10 rounded-full whitespace-nowrap px-3.5 py-1.5 text-sm font-medium shadow-lg after:absolute after:-bottom-1 after:left-5 after:size-2.5 after:rotate-45 after:bg-inherit " + className}>
      {children}
    </span>
  );
}

// `base` is "/" off the landing page so the section links lead back to it.
export function SiteNav({ base = "" }: { base?: string }) {
  return (
    <nav aria-label="Features" className="hidden gap-7 text-muted-foreground md:flex">
      <a href={base + "#features"}>Features</a>
      <a href={base + "#agents"}>Agents</a>
      <a href={base + "#pricing"}>Pricing</a>
      <a href={base + "#faq"}>FAQ</a>
    </nav>
  );
}

export function SiteFooter({ base = "" }: { base?: string }) {
  return (
    <footer className="flex flex-wrap items-center justify-between gap-4 border-t px-2 py-8 sm:px-4">
      <Brand />
      <nav aria-label="Footer" className="flex gap-4 text-xs leading-7 text-muted-foreground">
        <a href={base + "#pricing"}>Pricing</a>
        <a href={base + "#faq"}>FAQ</a>
        <a href="mailto:hey@yagyaraj.com">Contact</a>
      </nav>
      <PolicyLinks />
      <small>© 2026 Postdock</small>
    </footer>
  );
}

const panel = "rounded-[2rem] bg-[light-dark(#f5f4f2,#1e1e1d)]";

export function PageHeader() {
  return (
    <header className={panel + " flex h-20 items-center justify-between gap-4 px-5 sm:px-10"}>
      <a href="/" aria-label="Postdock home">
        <Brand />
      </a>
      <SiteNav base="/" />
      <ThemeToggle />
    </header>
  );
}

function Hero({ onStart }: { onStart: Start }) {
  return (
    <div className={panel + " px-5 overflow-hidden pb-14 shadow-[0_30px_80px_-40px_rgb(0_0_0/.25)] sm:px-10"}>
      <header className="flex h-20 items-center justify-between gap-4">
        <Brand />
        <SiteNav />
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <Button variant="outline" className="rounded-full" onClick={onStart}>
            Sign in
          </Button>
        </div>
      </header>
      <h1 className="mx-auto mt-10 max-w-3xl text-center text-[clamp(2.4rem,6.4vw,4.6rem)] leading-[1.02] font-semibold tracking-[-.055em] md:mt-14">
        Your social media,
        <br />
        run by agents.
      </h1>
      <div className="fan relative mx-auto mt-14 h-[170px] max-w-5xl sm:h-[300px] lg:h-[350px]" aria-hidden>
        <div className="absolute inset-x-0 top-0 h-[350px] origin-top scale-[.42] sm:scale-75 lg:scale-100">
          <Tag className="-top-7 left-[calc(50%-330px)] bg-primary text-primary-foreground">
            <Sparkles className="mr-1.5 inline size-3.5" />
            Drafted by your agent
          </Tag>
          <Tag className="-top-4 left-[calc(50%+250px)] bg-foreground text-background">Scheduled · Tue 9:00 AM</Tag>
          {fan.map((post) => (
            <article
              key={post.channel}
              className="fan-card flex h-[280px] w-[220px] flex-col overflow-hidden rounded-2xl border bg-card p-3.5 text-left shadow-xl"
              style={{ "--x": post.x + "px", "--r": post.r + "deg", "--y": post.y + "px" } as React.CSSProperties}
            >
              <div className="flex items-center gap-2">
                <Icon channel={post.channel} />
                <span className="truncate text-xs font-medium">{post.handle}</span>
              </div>
              {post.media && <div className="mt-3 min-h-0 flex-1 rounded-lg" style={{ background: post.media }} />}
              <p className={post.media ? "mt-3 line-clamp-2 text-[13px] leading-snug" : "mt-3 flex-1 text-[15px] leading-snug"}>{post.text}</p>
              <time className="mt-3 flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                <CalendarDays className="size-3" />
                {post.time}
              </time>
            </article>
          ))}
        </div>
      </div>
      <p className="mx-auto mt-8 max-w-lg text-center text-base leading-relaxed text-muted-foreground">
        Write once, schedule to X, LinkedIn, Instagram and five more. Let Claude or any AI agent draft, plan and reply for you. Nothing goes out until you say so.
      </p>
      <div className="mt-7 flex justify-center gap-3">
        <Button size="lg" className="rounded-full" onClick={onStart}>
          Start posting free
        </Button>
        <Button size="lg" variant="ghost" className="rounded-full" asChild>
          <a href="#how">See how it works</a>
        </Button>
      </div>
    </div>
  );
}

export function Landing({ onStart }: { onStart: Start }) {
  return (
    <div className="mx-auto max-w-6xl px-3 pt-3 sm:px-6 sm:pt-6">
      <Hero onStart={onStart} />
      <main className="px-2 sm:px-4">
        <ul aria-label="Supported platforms" className="flex flex-wrap justify-center gap-x-7 gap-y-3 py-12 text-sm text-muted-foreground">
          {channels.map((channel) => (
            <li key={channel} className="flex items-center gap-2">
              <Icon channel={channel} />
              {names[channel]}
            </li>
          ))}
        </ul>

        <section className="py-16 text-center">
          <h2 className="text-3xl font-semibold tracking-tight">Posting everywhere shouldn’t be a second job.</h2>
          <div className="mt-10 grid gap-4 text-left md:grid-cols-3">
            {problems.map((problem) => (
              <p key={problem} className="rounded-2xl border p-6 text-base leading-relaxed text-muted-foreground">
                {problem}
              </p>
            ))}
          </div>
        </section>

        <section id="features" className="grid items-center gap-12 py-16 lg:grid-cols-2">
          <div>
            <Eyebrow icon={CalendarDays}>Features</Eyebrow>
            <h2 className="text-3xl font-semibold tracking-tight">One place to plan, post and reply.</h2>
            <dl className="mt-8 space-y-6">
              {features.map(([I, title, text]) => (
                <div key={title} className="flex gap-4">
                  <I className="mt-0.5 size-5 flex-none text-primary" />
                  <div>
                    <dt className="font-medium">{title}</dt>
                    <dd className="mt-1 text-muted-foreground">{text}</dd>
                  </div>
                </div>
              ))}
            </dl>
          </div>
          <div className="rounded-2xl border bg-card shadow-xs">
            <div className="flex items-center gap-2 border-b px-4 py-3">
              <CalendarDays className="size-4" />
              <strong>Upcoming posts</strong>
              <small className="ml-auto">Example</small>
            </div>
            <div className="grid grid-cols-7 gap-1 border-b p-3 text-center font-mono text-xs">
              {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((day, i) => (
                <div key={day} className={i === 1 ? "rounded-md bg-primary py-2 text-primary-foreground" : "py-2 text-muted-foreground"}>
                  {day}
                  <div className="mt-1 text-sm">{i + 12}</div>
                </div>
              ))}
            </div>
            <div className="divide-y">
              {schedule.map(([channel, title, kind, time]) => (
                <article key={channel} className="flex items-center gap-3 px-4 py-3.5">
                  <Icon channel={channel} />
                  <div>
                    <div className="font-medium">{title}</div>
                    <small>
                      {names[channel]} · {kind}
                    </small>
                  </div>
                  <time className="ml-auto font-mono text-xs whitespace-nowrap text-muted-foreground">{time}</time>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="agents" className="grid items-center gap-12 py-16 lg:grid-cols-2">
          <div className="lg:order-2">
            <Eyebrow icon={Bot}>Agents</Eyebrow>
            <h2 className="text-3xl font-semibold tracking-tight">Tell your agent what to post. Postdock handles the rest.</h2>
            <p className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground">
              Postdock works as an MCP server. Ask your assistant to “post the launch thread on X and LinkedIn Tuesday at 9”, and it shows up in your planner, ready for review. It can only do what you allow.
            </p>
          </div>
          <div className="space-y-3 rounded-2xl border bg-card p-5">
            <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-muted px-4 py-2.5">Schedule this week’s tips for LinkedIn and Threads.</p>
            <div className="flex max-w-[90%] gap-2.5">
              <span className="grid size-7 flex-none place-items-center rounded-full bg-primary text-primary-foreground">
                <Bot className="size-4" />
              </span>
              <p className="rounded-2xl rounded-tl-sm border px-4 py-2.5">Done. 5 posts drafted, Mon–Fri at 10 AM. Review them in Postdock.</p>
            </div>
            <div className="ml-9 grid gap-2 sm:grid-cols-2">
              {(["linkedin", "threads"] as const).map((channel) => (
                <div key={channel} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs">
                  <Icon channel={channel} />
                  {names[channel]} · 5 drafts
                  <Check className="ml-auto size-3.5 text-primary" />
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="replies" className="grid items-center gap-12 py-16 md:grid-cols-2">
          <div>
            <Eyebrow icon={MessagesSquare}>Instagram auto-replies</Eyebrow>
            <h2 className="text-3xl font-semibold tracking-tight">
              They comment “link”.
              <br />
              You send the details.
            </h2>
            <p className="mt-4 max-w-sm text-muted-foreground">Choose a post or Reel, set a keyword and write your reply. Turn the rule on when you’re ready.</p>
          </div>
          <article className="rounded-2xl border bg-card p-5">
            <div className="mb-4 flex items-center gap-2">
              <Icon channel="instagram" />
              <strong>New comment</strong>
              <small className="ml-auto">Example rule</small>
            </div>
            <p>
              Can I get the <mark className="rounded-sm bg-primary/10 px-1 text-foreground">link</mark> to the collection?
            </p>
            <div className="mt-4 border-l-2 pl-4">
              <small>Public reply</small>
              <p className="mb-3">Just sent it to your inbox!</p>
              <small>Private message</small>
              <p>Here’s the early access link → shop.example/early</p>
            </div>
          </article>
        </section>

        <section id="how" className="py-16 text-center">
          <h2 className="text-3xl font-semibold tracking-tight">How it works</h2>
          <ol className="mt-10 grid gap-4 text-left md:grid-cols-3">
            {steps.map(([I, title, text], i) => (
              <li key={title} className="rounded-2xl border p-6">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs text-muted-foreground">0{i + 1}</span>
                  <I className="size-5 text-primary" />
                </div>
                <h3 className="mt-4 font-medium">{title}</h3>
                <p className="mt-1 text-muted-foreground">{text}</p>
              </li>
            ))}
          </ol>
          <Button size="lg" className="mt-8 rounded-full" onClick={onStart}>
            Connect my first account <ArrowRight />
          </Button>
        </section>

        <section id="pricing" className="py-16">
          <h2 className="text-center text-3xl font-semibold tracking-tight">Pricing</h2>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {plans.map((plan) => (
              <div key={plan.name} className={"flex flex-col rounded-2xl border p-6 " + (plan.popular ? "border-primary shadow-lg" : "")}>
                <div className="flex items-center justify-between">
                  <h3 className="font-medium">{plan.name}</h3>
                  {plan.popular && <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">Most popular</span>}
                </div>
                <p className="mt-4 text-4xl font-semibold tracking-tight">
                  {plan.price}
                  {plan.price !== "$0" && <span className="text-base font-normal text-muted-foreground">/mo</span>}
                </p>
                <small className="mt-1">{plan.for}</small>
                <ul className="mt-6 flex-1 space-y-2.5">
                  {plan.items.map((item) => (
                    <li key={item} className="flex gap-2">
                      <Check className="mt-0.5 size-4 flex-none text-primary" />
                      {item}
                    </li>
                  ))}
                </ul>
                <Button className="mt-6 rounded-full" variant={plan.popular ? "default" : "outline"} onClick={onStart}>
                  {plan.cta}
                </Button>
              </div>
            ))}
          </div>
        </section>

        <section id="faq" className="grid gap-8 py-16 md:grid-cols-[1fr_2fr]">
          <h2 className="text-3xl font-semibold tracking-tight">Common questions</h2>
          <Accordion type="single" collapsible>
            {faq.map(([question, answer]) => (
              <AccordionItem value={question} key={question}>
                <AccordionTrigger>{question}</AccordionTrigger>
                <AccordionContent>{answer}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </section>

        <section className={panel + " my-16 px-6 py-16 text-center"}>
          <h2 className="text-3xl font-semibold tracking-tight">Your next post could already be scheduled.</h2>
          <p className="mt-3 text-muted-foreground">Connect an account and plan your week in minutes.</p>
          <Button size="lg" className="mt-7 rounded-full" onClick={onStart}>
            Plan my week <ArrowRight />
          </Button>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
