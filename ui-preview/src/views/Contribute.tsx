import { useRef, useState, type FormEvent, type ReactNode } from "react"
import { Award, Check, Copy, Plus, Share2, TriangleAlert, UserRound, X } from "lucide-react"

import type { Contribution, EventItem, Reward, StaticData } from "@/lib/api"
import { dateLabel, today } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { BlurFade } from "@/components/ui/blur-fade"

// Demo accounts, as in the vanilla app: kept in memory for this session only.
interface Account {
  name: string
  email: string
  points: number
  contributions: Contribution[]
  redeemed: (Reward & { code: string })[]
  shares: string[]
}

const STATUS_STEPS = ["submitted", "reviewing", "verified"] as const
const STATUS_BADGE: Record<Contribution["status"], string> = {
  submitted: "bg-muted text-muted-foreground",
  reviewing: "bg-amber-50 text-amber-700 ring-amber-600/20 dark:bg-amber-950/40 dark:text-amber-300",
  verified: "bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-950/40 dark:text-emerald-300",
  rejected: "bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-950/40 dark:text-rose-300",
}
const SHARE_PLATFORMS = ["LinkedIn", "Facebook", "X"]
const capitalize = (text: string) => text[0].toUpperCase() + text.slice(1)

interface Props {
  data: StaticData
  events: EventItem[]
  onPublish: (event: EventItem) => void
  notify: (message: string) => void
}

export function Contribute({ data, events, onPublish, notify }: Props) {
  const [accounts, setAccounts] = useState<Record<string, Account>>({})
  const [current, setCurrent] = useState<string | null>(null)
  const [dialog, setDialog] = useState<"contribute" | "account" | null>(null)
  const nextId = useRef(data.contributions.length + 1)
  const session = current ? accounts[current] : null

  const save = (account: Account, key = current!) => setAccounts((all) => ({ ...all, [key]: account }))

  function login(name: string, email: string) {
    const key = email.toLowerCase()
    if (!accounts[key]) save({ name, email, points: 100, contributions: structuredClone(data.contributions), redeemed: [], shares: [] }, key)
    setCurrent(key)
    notify("Signed in as a contributor.")
  }

  if (!session) return <AuthCard onLogin={login} notify={notify} />

  const verified = session.contributions.filter((c) => c.status === "verified").length
  const pending = session.contributions.filter((c) => c.status === "submitted" || c.status === "reviewing").length
  const reputation = session.redeemed.some((r) => r.id === "badge") ? "Builder" : verified >= 5 ? "Trusted" : verified >= 2 ? "Rising" : "New"

  function updateContribution(id: string, changes: Partial<Contribution>, points = 0) {
    save({ ...session!, points: session!.points + points, contributions: session!.contributions.map((c) => (c.id === id ? { ...c, ...changes } : c)) })
  }

  function review(item: Contribution) {
    if (item.status === "submitted") {
      updateContribution(item.id, { status: "reviewing", note: "Validation started. Complete the review again to finish." })
      return notify("Contribution moved to review. No points awarded yet.")
    }
    const duplicate = events.some(
      (e) => (item.link && item.link === e.link) || (e.title.toLowerCase() === item.title.toLowerCase() && e.date === item.date),
    )
    if (duplicate || item.date < today()) {
      updateContribution(item.id, {
        status: "rejected",
        note: duplicate ? "This event is already in the public feed. No points awarded." : "The event date has passed. No points awarded.",
      })
      return notify("Contribution rejected.")
    }
    updateContribution(item.id, { status: "verified", note: "Validation complete. Published to the public feed. +50 points awarded." }, 50)
    onPublish({
      id: item.id,
      title: item.title,
      niche: item.niche,
      type: item.type,
      date: item.date,
      state: item.state,
      price: "Free",
      description: item.notes || "A community-submitted event.",
      status: "verified",
      link: item.link,
    })
    notify("Verified. +50 points; event added to Explore.")
  }

  function redeem(reward: Reward) {
    if (session!.points < reward.cost || session!.redeemed.some((r) => r.id === reward.id)) return
    const code = `DT-${reward.id.toUpperCase()}-${String(session!.redeemed.length + 1).padStart(3, "0")}`
    save({ ...session!, points: session!.points - reward.cost, redeemed: [...session!.redeemed, { ...reward, code }] })
    notify(reward.type === "badge" ? "Community Builder badge unlocked." : "Voucher unlocked.")
  }

  function share(platform: string) {
    const key = `${today()}:${platform}`
    if (session!.shares.includes(key)) return
    save({ ...session!, points: session!.points + 10, shares: [...session!.shares, key] })
    notify(`+10 points for sharing on ${platform}.`)
  }

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      notify("Voucher code copied.")
    } catch {
      notify(`Copy this code manually: ${code}`)
    }
  }

  function submitContribution(item: Omit<Contribution, "id" | "status" | "note">) {
    const contribution: Contribution = {
      ...item,
      id: `contrib-${nextId.current++}`,
      status: "submitted",
      note: "Submitted for validation. Not visible in Explore until verified.",
    }
    save({ ...session!, contributions: [contribution, ...session!.contributions] })
    setDialog(null)
    notify("Contribution submitted. Follow its progress from your dashboard.")
  }

  function saveAccount(name: string, email: string, passwordChanged: boolean) {
    const key = email.toLowerCase()
    if (accounts[key] && key !== current) return notify("That email belongs to another account.")
    setAccounts((all) => {
      const { [current!]: _old, ...rest } = all
      return { ...rest, [key]: { ...session!, name, email } }
    })
    setCurrent(key)
    setDialog(null)
    notify(passwordChanged ? "Profile saved. Password updated." : "Profile saved.")
  }

  const vouchers = session.redeemed.filter((r) => r.type === "voucher")

  return (
    <div className="grid gap-6">
      <BlurFade inView delay={0.2}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Contributor</p>
            <h2 className="text-2xl font-semibold tracking-tight">{session.name}</h2>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setDialog("account")}><UserRound /> Account</Button>
            <Button onClick={() => setDialog("contribute")}><Plus /> New contribution</Button>
          </div>
        </div>
      </BlurFade>

      <BlurFade inView delay={0.25}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Points"><span className="tabular-nums">{session.points}</span></Stat>
          <Stat label="Verified">{verified}</Stat>
          <Stat label="Pending">{pending}</Stat>
          <Stat label="Reputation">{reputation}</Stat>
        </div>
      </BlurFade>

      <Card>
        <CardHeader>
          <CardTitle>My contributions</CardTitle>
          <CardDescription>Each event is validated before it appears in Explore. Complete a review to move it along.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="divide-y rounded-lg border">
            {session.contributions.map((item) => (
              <div key={item.id} className="flex flex-wrap items-start justify-between gap-3 p-3.5">
                <div className="grid min-w-0 flex-1 gap-1.5">
                  <p className="font-medium">{item.title}</p>
                  <p className="text-xs text-muted-foreground">{item.niche} · {item.state} · {dateLabel(item.date)}</p>
                  <Steps status={item.status} />
                  <p className="text-xs text-muted-foreground">{item.note}</p>
                  {item.notes && <p className="text-xs">Your notes: {item.notes}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-transparent ring-inset", STATUS_BADGE[item.status])}>
                    {capitalize(item.status)}
                  </span>
                  {(item.status === "submitted" || item.status === "reviewing") && (
                    <Button size="sm" variant="outline" onClick={() => review(item)}>Complete review</Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Award className="size-4" /> Rewards</CardTitle>
            <CardDescription>Exchange points for partner vouchers and badges.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {data.rewards.map((reward) => {
              const redeemed = session.redeemed.some((r) => r.id === reward.id)
              return (
                <div key={reward.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                  <div className="grid gap-0.5">
                    <p className="text-sm font-medium">{reward.title}</p>
                    <p className="text-xs text-muted-foreground">{reward.partner}</p>
                    <p className="text-xs">{reward.cost} points</p>
                  </div>
                  <Button size="sm" variant="outline" disabled={redeemed || session.points < reward.cost} onClick={() => redeem(reward)}>
                    {redeemed ? <><Check /> Redeemed</> : "Redeem"}
                  </Button>
                </div>
              )
            })}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Share2 className="size-4" /> Share &amp; earn</CardTitle>
            <CardDescription>Claim +10 points for sharing, once per platform per day.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5">
            <div className="flex flex-wrap gap-2">
              {SHARE_PLATFORMS.map((platform) => {
                const shared = session.shares.includes(`${today()}:${platform}`)
                return (
                  <Button key={platform} size="sm" variant="outline" disabled={shared} onClick={() => share(platform)}>
                    {platform} · {shared ? "Claimed" : "+10"}
                  </Button>
                )
              })}
            </div>
            <div className="grid gap-2">
              <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">My vouchers</p>
              {vouchers.length ? (
                vouchers.map((voucher) => (
                  <div key={voucher.code} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                    <div className="grid gap-1">
                      <p className="text-sm">{voucher.title}</p>
                      <code className="w-fit rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{voucher.code}</code>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => copy(voucher.code)}><Copy /> Copy</Button>
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">No vouchers yet. Redeem a reward to see it here.</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <Dialog open={dialog === "contribute"} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent className="max-h-[90svh] gap-5 overflow-y-auto p-6 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New contribution</DialogTitle>
            <DialogDescription>Verified events appear in Explore; track progress from your dashboard.</DialogDescription>
          </DialogHeader>
          {dialog === "contribute" && <ContributionForm data={data} onSubmit={submitContribution} onCancel={() => setDialog(null)} />}
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "account"} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent className="gap-5 p-6 sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Account</DialogTitle>
            <DialogDescription>Profile edits last for this session.</DialogDescription>
          </DialogHeader>
          {dialog === "account" && (
            <AccountForm
              account={session}
              onSave={saveAccount}
              onLogout={() => {
                setDialog(null)
                setCurrent(null)
                notify("Logged out.")
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Card className="gap-1 py-4">
      <CardContent className="px-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="text-2xl font-semibold tracking-tight">{children}</p>
      </CardContent>
    </Card>
  )
}

function Steps({ status }: { status: Contribution["status"] }) {
  const index = STATUS_STEPS.indexOf(status as (typeof STATUS_STEPS)[number])
  return (
    <ol className="flex flex-wrap items-center gap-1 text-[11px]" aria-label="Validation progress">
      {STATUS_STEPS.map((step, i) => {
        const failed = status === "rejected" && i === 2
        const done = status === "rejected" ? i < 2 : status === "verified" || i < index
        const now = !done && !failed && i === index
        return (
          <li
            key={step}
            className={cn(
              "flex items-center gap-1 rounded-full border px-2 py-0.5",
              done && "border-emerald-200 text-emerald-700 dark:border-emerald-900 dark:text-emerald-300",
              now && "border-cyan-300 font-medium text-cyan-800 dark:border-[#388bfd66] dark:text-[#58a6ff]",
              failed && "border-rose-200 text-rose-700 dark:border-rose-900 dark:text-rose-300",
              !done && !now && !failed && "text-muted-foreground",
            )}
          >
            {done && <Check className="size-3" />}
            {failed && <X className="size-3" />}
            {failed ? "Rejected" : capitalize(step)}
          </li>
        )
      })}
    </ol>
  )
}

function AuthCard({ onLogin, notify }: { onLogin: (name: string, email: string) => void; notify: (message: string) => void }) {
  const [signup, setSignup] = useState(false)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")

  function submit(event: FormEvent) {
    event.preventDefault()
    const display = signup ? name.trim() : email.split("@")[0]
    if (!display) return notify("Enter a display name.")
    onLogin(display, email.trim())
  }

  return (
    <BlurFade inView delay={0.25}>
      <Card className="mx-auto max-w-md">
        <CardHeader>
          <CardTitle>{signup ? "Become a contributor" : "Contributor login"}</CardTitle>
          <CardDescription>Report Malaysian tech events, earn points, redeem partner rewards. Accounts are demo-only and last for this session.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <Button variant="outline" className="w-full" onClick={() => onLogin("Aisyah Rahman", "aisyah@example.com")}>
            Continue as guest
          </Button>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
          </div>
          <form className="grid gap-4" onSubmit={submit}>
            {signup && (
              <div className="grid gap-2">
                <Label htmlFor="auth-name">Name</Label>
                <Input id="auth-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="auth-email">Email</Label>
              <Input id="auth-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="auth-password">Password</Label>
              <Input id="auth-password" type="password" required minLength={4} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
            </div>
            <Button type="submit" className="w-full">{signup ? "Create account" : "Log in"}</Button>
          </form>
          <p className="text-center text-sm text-muted-foreground">
            {signup ? "Already a contributor?" : "New here?"}{" "}
            <button type="button" className="font-medium text-cyan-700 hover:underline dark:text-[#58a6ff]" onClick={() => setSignup(!signup)}>
              {signup ? "Log in" : "Create an account"}
            </button>
          </p>
        </CardContent>
      </Card>
    </BlurFade>
  )
}

function ContributionForm({
  data,
  onSubmit,
  onCancel,
}: {
  data: StaticData
  onSubmit: (item: Omit<Contribution, "id" | "status" | "note">) => void
  onCancel: () => void
}) {
  const blank = { link: "", title: "", niche: data.niches[0].name, type: data.types[0], date: "", state: data.states[0], notes: "" }
  const [form, setForm] = useState(blank)
  const [error, setError] = useState("")
  const set = (key: keyof typeof blank) => (value: string) => setForm((f) => ({ ...f, [key]: value }))

  function fillSample() {
    const date = new Date()
    date.setDate(date.getDate() + 7)
    setForm({
      link: "https://example.com/events/web-accessibility-workshop",
      title: "Web Accessibility Workshop",
      niche: "Web development",
      type: "Workshop",
      date: date.toISOString().slice(0, 10),
      state: "Online",
      notes: "A hands-on session on keyboard navigation and accessible forms.",
    })
    setError("")
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    let url: URL
    try {
      url = new URL(form.link)
    } catch {
      return setError("Enter a valid event link.")
    }
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
      return setError("Use a public HTTP or HTTPS event link without embedded credentials.")
    }
    if (!form.title.trim()) return setError("Enter an event name.")
    if (!form.date) return setError("Pick the event date.")
    url.hash = ""
    onSubmit({ ...form, title: form.title.trim(), notes: form.notes.trim(), link: url.href })
  }

  return (
    <form className="grid gap-4" onSubmit={submit}>
      <Button type="button" size="sm" variant="outline" className="w-fit" onClick={fillSample}>Fill sample data</Button>
      <div className="grid gap-2">
        <Label htmlFor="c-link">Event link</Label>
        <Input id="c-link" type="url" required value={form.link} onChange={(e) => set("link")(e.target.value)} placeholder="Paste a public event or social post link" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="c-title">Event name</Label>
        <Input id="c-title" required value={form.title} onChange={(e) => set("title")(e.target.value)} placeholder="e.g. Build With AI KL" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Choice id="c-niche" label="Niche" value={form.niche} onChange={set("niche")} options={data.niches.map((n) => n.name)} />
        <Choice id="c-type" label="Type" value={form.type} onChange={set("type")} options={data.types} />
        <div className="grid gap-2">
          <Label htmlFor="c-date">Date</Label>
          <Input id="c-date" type="date" required min={today()} value={form.date} onChange={(e) => set("date")(e.target.value)} />
        </div>
        <Choice id="c-state" label="Location" value={form.state} onChange={set("state")} options={[...data.states, "Online"]} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="c-notes">Notes <span className="font-normal text-muted-foreground">(optional)</span></Label>
        <Textarea id="c-notes" rows={2} value={form.notes} onChange={(e) => set("notes")(e.target.value)} placeholder="Anything reviewers should know" />
      </div>
      {error && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit">Submit for validation</Button>
      </div>
    </form>
  )
}

function Choice({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange: (value: string) => void; options: string[] }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>{options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  )
}

function AccountForm({ account, onSave, onLogout }: { account: Account; onSave: (name: string, email: string, passwordChanged: boolean) => void; onLogout: () => void }) {
  const [name, setName] = useState(account.name)
  const [email, setEmail] = useState(account.email)
  const [password, setPassword] = useState("")
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (name.trim()) onSave(name.trim(), email.trim(), Boolean(password))
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor="acc-name">Display name</Label>
        <Input id="acc-name" required value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="acc-email">Email</Label>
        <Input id="acc-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="acc-pass">New password</Label>
        <Input id="acc-pass" type="password" minLength={4} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter a new password" />
      </div>
      <div className="flex justify-between gap-2">
        <Button type="button" variant="destructive" onClick={onLogout}>Log out</Button>
        <Button type="submit">Save</Button>
      </div>
    </form>
  )
}
