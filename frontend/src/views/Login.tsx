// Log in / create an account (demo: any email works; the demo account comes with linked accounts and saved analyses).
import { useState, type FormEvent } from "react"

import { DEMO_EMAIL, DEMO_NAME, login, toast, useStore } from "@/lib/store"
import { Eyebrow, StickerBand } from "@/components/demo-ui"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { BlurFade } from "@/components/ui/blur-fade"

const LOGIN_COPY: Record<string, [string, string, string]> = {
  analyze: ["Analyze your fit", "Log in to run your analysis", "We kept your target job. Once you're in, we scan the accounts you've linked."],
  contribute: ["Help the community find its next event", "Contributor login", "Share public tech events in Malaysia. We’ll review each listing before it appears in Explore."],
  rewards: ["Rewards shop", "Log in to see your rewards", "Spend the points you earn from verified event contributions on tech event tickets."],
  profile: ["Welcome to DeveloperTangan", "Log in", "One account for analyzing your fit, saving your sessions and contributing events."],
}

export function Login() {
  const { authNext } = useStore()
  const [signup, setSignup] = useState(false)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [eyebrow, title, intro] = LOGIN_COPY[authNext ?? ""] ?? LOGIN_COPY.profile

  function signIn(displayName: string, address: string) {
    location.hash = login(displayName, address)
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    const display = signup ? name.trim() : email.split("@")[0]
    if (!display) return toast("Enter a display name.")
    signIn(display, email.trim())
  }

  return (
    <div className="relative isolate grid min-h-[70svh] place-items-start justify-center pt-14 pb-10">
      <StickerBand tall />
      <BlurFade inView delay={0.1} className="w-full max-w-sm">
        <Card>
          <CardContent className="grid gap-5 p-7">
            <div className="grid gap-1.5">
              <Eyebrow>{eyebrow}</Eyebrow>
              <h1 className="text-2xl font-semibold tracking-tight">{signup ? "Create your account" : title}</h1>
              <p className="text-sm text-muted-foreground">{intro}</p>
            </div>
            <Button type="button" variant="outline" onClick={() => signIn(DEMO_NAME, DEMO_EMAIL)}>
              Continue with the demo account
            </Button>
            <form className="grid gap-4" onSubmit={submit}>
              {signup && (
                <div className="grid gap-2">
                  <Label htmlFor="authName">Name</Label>
                  <Input id="authName" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="authEmail">Email</Label>
                <Input id="authEmail" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="authPass">Password</Label>
                <Input id="authPass" type="password" required minLength={4} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
              </div>
              <Button type="submit">{signup ? "Create account" : "Log in"}</Button>
            </form>
            <p className="text-center text-sm">
              {signup ? "Already have an account?" : "New here?"}{" "}
              <button type="button" className="font-medium text-cyan-700 hover:underline dark:text-[#58a6ff]" onClick={() => setSignup(!signup)}>
                {signup ? "Log in" : "Create an account"}
              </button>
            </p>
          </CardContent>
        </Card>
      </BlurFade>
    </div>
  )
}
