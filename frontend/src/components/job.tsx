// Job posting card + detail dialog, shared by Analyze (ranked jobs) and Explore (live postings behind the map).
import { useState, type ReactNode } from "react"
import { ArrowUpRight } from "lucide-react"

import type { Job } from "@/lib/api"
import { safeUrl } from "@/lib/format"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"

export function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{label}</p>
      {children}
    </div>
  )
}

export function JobCard({ job, badge }: { job: Omit<Job, "tier">; badge?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const url = safeUrl(job.url)
  const meta = [job.location, job.schedule, job.remote ? "Remote-friendly" : "", job.posted].filter(Boolean)
  return (
    <>
      <div className="flex flex-col gap-2 rounded-xl border p-4 transition-shadow hover:shadow-md">
        {badge}
        <h3 className="mt-1 leading-snug font-semibold">{job.title}</h3>
        <p className="text-sm">{job.company}</p>
        <p className="text-xs text-muted-foreground">{job.location}</p>
        <div className="mt-auto flex items-center justify-between pt-2">
          <span className="text-xs">{job.salary}</span>
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Details</Button>
        </div>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85svh] gap-5 overflow-y-auto p-6 sm:max-w-2xl sm:p-8">
          <DialogHeader className="pr-6">
            {badge && <div>{badge}</div>}
            <DialogTitle className="pt-1">{job.title}</DialogTitle>
            <DialogDescription>
              <span className="font-medium text-foreground">{job.company}</span> · {meta.join(" · ")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-1.5">
            {[job.salary, job.via ? `via ${job.via}` : ""].filter(Boolean).map((fact) => (
              <Badge key={fact} variant="secondary">{fact}</Badge>
            ))}
          </div>
          <JobText text={job.description} />
          {(job.highlights ?? []).map((h) => (
            <Section key={h.title} label={h.title}>
              <ul className="list-disc pl-5 text-sm">{h.items.map((item) => <li key={item}>{item}</li>)}</ul>
            </Section>
          ))}
          {url && (
            <div className="flex justify-end">
              <Button asChild>
                <a href={url} target="_blank" rel="noopener noreferrer">View full posting <ArrowUpRight /></a>
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

// Cleaned job text (see clean_description): blank lines separate blocks, bullets start with "• ".
export function JobText({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let bullets: string[] = []
  const lines = String(text || "").split("\n").map((l) => l.trim())
  const flush = () => {
    if (bullets.length) blocks.push(<ul key={blocks.length} className="list-disc pl-5">{bullets.map((b) => <li key={b}>{b}</li>)}</ul>)
    bullets = []
  }
  lines.forEach((line, i) => {
    if (!line) return flush()
    if (line.startsWith("• ")) return void bullets.push(line.slice(2))
    flush()
    const field = line.match(/^([A-Z][\w &/-]{1,24}):\s+(.+)$/)
    const next = lines.slice(i + 1).find(Boolean)
    if (field) blocks.push(<p key={blocks.length}><strong>{field[1]}:</strong> {field[2]}</p>)
    else if (next && line.length <= 48 && !/[.!?,;:]$/.test(line)) blocks.push(<h5 key={blocks.length} className="pt-2 font-semibold">{line}</h5>)
    else blocks.push(<p key={blocks.length}>{line}</p>)
  })
  flush()
  return <div className="grid gap-2 text-sm leading-relaxed text-foreground/90">{blocks}</div>
}
