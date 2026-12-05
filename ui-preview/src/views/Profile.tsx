// Your profile: linked accounts (what Analyze may read), saved analyses and contributor stats. Linking is simulated:
// OAuth platforms "sign in", the rest verify a code placed in the profile bio.
import { useMemo, useState, type FormEvent } from "react"
import { Check, Copy } from "lucide-react"

import { dateLabel } from "@/lib/format"
import { MOCK, TIER_LABELS, initials, isOAuth, overallOf, platformNamed, profileHandle, profileUrl, recognizeProfile, timeAgo } from "@/lib/demo"
import { copyText, getState, logout, openSavedAnalysis, toast, update, useStore, type Account } from "@/lib/store"
import { cn } from "@/lib/utils"
import { Avatar, Eyebrow, PlatformLogo, TIER_STYLES } from "@/components/demo-ui"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { BlurFade } from "@/components/ui/blur-fade"

export function Profile({ active }: { active: boolean }) {
  const store = useStore()
  const session = store.session
  const [linking, setLinking] = useState<{ platform: string; handle: string } | null>(null)
  const [editing, setEditing] = useState(false)

  // Analyze sent you here to link a platform: open its dialog once (state set while rendering, React's pattern for
  // adjusting state to a change; the flag is plain data, so marking it needs no re-render of its own).
  const linkReturn = store.linkReturn
  if (active && session && linkReturn && !linkReturn.opened && !session.linked[linkReturn.platform]) {
    getState().linkReturn!.opened = true
    setLinking({ platform: linkReturn.platform, handle: linkReturn.handle })
  }

  const sorted = useMemo(() => (session ? [...MOCK.platforms].sort((a, b) => Number(!!session.linked[b.name]) - Number(!!session.linked[a.name])) : []), [session])
  if (!session) return null

  const verified = session.contributions.filter((item) => item.status === "verified").length
  const analyses = [...session.analyses].sort((a, b) => b.updated.localeCompare(a.updated))
  const stats: [string, string, string, string?][] = [
    ["Linked accounts", String(Object.keys(session.linked).length), ` / ${MOCK.platforms.length}`],
    ["Saved analyses", String(session.analyses.length), "", "#analyze"],
    ["Contributor points", String(session.points), "", "#contribute"],
    ["Verified events", String(verified), "", "#contribute"],
  ]
  const returnDone = linkReturn ? Boolean(session.linked[linkReturn.platform]) : false

  return (
    <div className="grid gap-5 pt-10">
      {linkReturn && (
        <Alert className={cn(returnDone ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/40" : "border-cyan-200 bg-cyan-50/60 dark:border-[#388bfd66] dark:bg-[#388bfd1a]")}>
          <AlertTitle>{returnDone ? `${linkReturn.platform} is linked` : `Link ${linkReturn.platform} to continue your analysis`}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {returnDone
                ? "Your analysis is waiting with everything you typed."
                : `You pasted a ${linkReturn.platform} profile${linkReturn.handle ? ` (@${linkReturn.handle})` : ""}. Link the account below to prove it's yours.`}
            </span>
            <Button asChild size="sm"><a href="#analyze">Back to your analysis →</a></Button>
          </AlertDescription>
        </Alert>
      )}

      <BlurFade inView>
        <Card>
          <CardContent className="flex flex-wrap items-center gap-5 max-sm:gap-4">
            <Avatar name={initials(session.name)} className="size-16 text-xl max-sm:size-14 max-sm:text-lg" />
            {/* On phones the name takes the rest of the avatar's row, so the buttons wrap below instead of squeezing it. */}
            <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-4.5rem)]">
              <Eyebrow>Your profile</Eyebrow>
              <h1 className="truncate text-3xl font-semibold tracking-tight max-sm:text-2xl max-sm:break-words max-sm:whitespace-normal">{session.name}</h1>
              <p className="text-sm text-muted-foreground max-sm:break-all">{session.email}</p>
            </div>
            <div className="flex gap-2 max-sm:w-full">
              <Button variant="outline" className="max-sm:flex-1" onClick={() => setEditing(true)}>Edit profile</Button>
              <Button variant="outline" className="text-rose-600 hover:text-rose-700 max-sm:flex-1 dark:text-rose-400" onClick={logout}>Log out</Button>
            </div>
          </CardContent>
        </Card>
      </BlurFade>

      <BlurFade inView delay={0.05}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {stats.map(([label, value, suffix, href]) => {
            const body = (
              <>
                <strong className="text-2xl font-semibold tabular-nums">{value}<span className="text-muted-foreground">{suffix}</span></strong>
                <span className="text-xs text-muted-foreground">{label}</span>
              </>
            )
            const cls = "grid gap-1 rounded-xl border bg-card p-4 shadow-sm"
            return href ? <a key={label} href={href} className={cn(cls, "transition-colors hover:border-cyan-300 dark:hover:border-[#388bfd66]")}>{body}</a> : <div key={label} className={cls}>{body}</div>
          })}
        </div>
      </BlurFade>

      <div className="grid items-start gap-5 md:grid-cols-[1.3fr_1fr]">
        <BlurFade inView delay={0.1}>
          <Card>
            <CardHeader>
              <CardTitle>Linked accounts</CardTitle>
              <CardDescription>
                Analyze only reads profiles you've linked here. Linking proves an account is yours, so nobody else can analyze it under your name. At
                least one must show practical work — GitHub, GitLab, Kaggle, CTFtime or itch.io.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-2">
                {sorted.map((platform) => {
                  const linked = session.linked[platform.name]
                  const wanted = linkReturn?.platform === platform.name && !linked
                  return (
                    <li
                      key={platform.name}
                      className={cn(
                        "flex items-center gap-3 rounded-lg border px-3 py-2.5",
                        linked && "border-emerald-200 bg-emerald-50/50 dark:border-emerald-900 dark:bg-emerald-950/30",
                        wanted && "ring-2 ring-cyan-500/60",
                      )}
                    >
                      <PlatformLogo name={platform.name} className="size-6" />
                      <span className="grid min-w-0 flex-1">
                        <strong className="text-sm font-medium">{platform.name}</strong>
                        <span className="truncate text-xs text-muted-foreground">
                          {linked ? `@${linked.handle} · linked ${dateLabel(linked.at)}` : isOAuth(platform.name) ? `Sign in with ${platform.name}` : "Profile code"}
                        </span>
                      </span>
                      {linked ? (
                        <>
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"><Check className="size-3" /> Linked</span>
                          <Button size="sm" variant="outline" onClick={() => unlink(platform.name)}>Unlink</Button>
                        </>
                      ) : (
                        <Button size="sm" variant={wanted ? "default" : "outline"} onClick={() => setLinking({ platform: platform.name, handle: "" })}>Link</Button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade inView delay={0.15}>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Your analyses</CardTitle>
              <a href="#analyze" className="text-sm text-cyan-700 hover:underline dark:text-[#58a6ff]">Open Analyze →</a>
            </CardHeader>
            <CardContent>
              {analyses.length ? (
                <ul className="grid gap-1">
                  {analyses.map((item) => {
                    const tier = overallOf(item.result.skills.map((skill) => skill.tier))
                    return (
                      <li key={item.id}>
                        <button type="button" onClick={() => openSavedAnalysis(item.id)} className="flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted">
                          <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", TIER_STYLES[tier].dot)} />
                          <span className="grid min-w-0">
                            <strong className="truncate text-sm font-medium">{item.name}</strong>
                            <span className="text-xs text-muted-foreground">{timeAgo(item.updated)} · {TIER_LABELS[tier].label}</span>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No analyses yet. <a href="#analyze" className="text-cyan-700 hover:underline dark:text-[#58a6ff]">Run your first one →</a></p>
              )}
            </CardContent>
          </Card>
        </BlurFade>
      </div>

      <LinkDialog target={linking} onClose={() => setLinking(null)} />
      <AccountDialog open={editing} session={session} onClose={() => setEditing(false)} />
    </div>
  )

  function unlink(name: string) {
    update((s) => void delete s.session!.linked[name])
    toast(`${name} unlinked.`)
  }
}

function LinkDialog({ target, onClose }: { target: { platform: string; handle: string } | null; onClose: () => void }) {
  const [handle, setHandle] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [code] = useState(() => `DT-${Math.random().toString(36).slice(2, 6).toUpperCase()}`)
  const name = target?.platform ?? ""
  const platform = platformNamed(name)
  const oauth = isOAuth(name)

  // a fresh form each time the dialog opens
  const [openedFor, setOpenedFor] = useState<typeof target>(null)
  if (target !== openedFor) {
    setOpenedFor(target)
    setHandle(target?.handle ?? "")
    setError("")
    setBusy(false)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    let value = handle.trim().replace(/^@/, "")
    const asUrl = /[/.]/.test(value) && recognizeProfile(value) ? profileUrl(value) : null
    if (asUrl && platform) value = profileHandle(asUrl, platform)
    if (!/^[\w.-]{1,39}$/.test(value)) return setError("Enter just your username, e.g. aisyah-dev.")
    setBusy(true)
    setTimeout(() => {
      update((s) => {
        if (s.session) s.session.linked[name] = { handle: value, at: new Date().toISOString().slice(0, 10) }
      })
      onClose()
      toast(`${name} linked as @${value}.`)
    }, 900)
  }

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="gap-5 p-6 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Link {name}</DialogTitle>
          <DialogDescription className="sr-only">Prove the {name} account is yours.</DialogDescription>
        </DialogHeader>
        <div className="flex gap-3 rounded-lg border bg-muted/40 p-3.5">
          <PlatformLogo name={name} className="size-6" />
          <div className="grid gap-1.5 text-sm">
            {oauth ? (
              <>
                <strong>Sign in with {name}</strong>
                <p className="text-muted-foreground">You'll approve read-only access on {name}: your public profile and projects. We never see your password and can't post or change anything.</p>
              </>
            ) : (
              <>
                <strong>Verify with a profile code</strong>
                <p className="text-muted-foreground">{name} has no sign-in for other apps. Put this code in your public {name} bio, then press Verify. You can remove it afterwards.</p>
                <p className="flex items-center gap-2">
                  <code className="rounded bg-background px-2 py-1 font-mono text-sm font-semibold">{code}</code>
                  <Button type="button" size="sm" variant="outline" onClick={() => copyText(code)}><Copy /> Copy</Button>
                </p>
              </>
            )}
          </div>
        </div>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="linkHandle">Your {name} username</Label>
            <Input id="linkHandle" required autoComplete="off" spellCheck={false} value={handle} onChange={(e) => setHandle(e.target.value)} autoFocus />
            <p className="text-xs text-muted-foreground">{oauth ? "Demo: no real sign-in happens, the username is taken as given." : "Demo: the code isn't really checked."}</p>
            {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? (oauth ? `Waiting for ${name}…` : "Checking your profile…") : oauth ? `Continue to ${name}` : "Verify"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function AccountDialog({ open, session, onClose }: { open: boolean; session: Account; onClose: () => void }) {
  const [name, setName] = useState(session.name)
  const [email, setEmail] = useState(session.email)
  const [password, setPassword] = useState("")
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setName(session.name)
      setEmail(session.email)
      setPassword("")
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return toast("Enter a display name.")
    const key = email.trim().toLowerCase()
    let clash = false
    update((s) => {
      const existing = s.accounts.get(key)
      if (existing && existing !== s.session) return void (clash = true)
      s.accounts.delete(s.session!.email.toLowerCase())
      s.session!.name = name.trim()
      s.session!.email = email.trim()
      s.accounts.set(key, s.session!)
    })
    if (clash) return toast("That email belongs to another account.")
    onClose()
    toast(password ? "Profile saved. Password updated." : "Profile saved.")
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="gap-5 p-6 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Account</DialogTitle>
          <DialogDescription>Profile edits last for this session.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="accName">Display name</Label>
            <Input id="accName" required value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="accEmail">Email</Label>
            <Input id="accEmail" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="accPass">New password</Label>
            <Input id="accPass" type="password" minLength={4} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter a new password" />
          </div>
          <div className="flex justify-between gap-2">
            <Button type="button" variant="outline" className="text-rose-600 dark:text-rose-400" onClick={() => { onClose(); logout() }}>Log out</Button>
            <Button type="submit">Save</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
