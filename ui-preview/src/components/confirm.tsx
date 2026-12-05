// The site's own confirm window, used in place of the browser's window.confirm(): `await confirmAction({...})`
// resolves true when you confirm, false when you cancel, press Esc or click outside. <ConfirmHost /> (in App) renders it.
import { useSyncExternalStore } from "react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

type Request = {
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  /** a destructive action (delete, cancel): the confirm button is red */
  destructive?: boolean
}

let current: (Request & { resolve: (ok: boolean) => void }) | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())

export function confirmAction(request: Request) {
  current?.resolve(false) // only one at a time: a new request cancels an open one
  return new Promise<boolean>((resolve) => {
    current = { ...request, resolve }
    emit()
  })
}

function settle(ok: boolean) {
  const open = current
  current = null
  emit()
  open?.resolve(ok)
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function ConfirmHost() {
  const request = useSyncExternalStore(subscribe, () => current)
  return (
    <Dialog open={!!request} onOpenChange={(open) => !open && settle(false)}>
      <DialogContent showCloseButton={false} className="gap-6 p-7 sm:max-w-md">
        <DialogHeader className="gap-2.5">
          <DialogTitle data-plain className="font-sans text-lg font-semibold">{request?.title}</DialogTitle>
          <DialogDescription>{request?.description}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="-mx-7 -mb-7 px-7 py-5">
          <Button variant="outline" onClick={() => settle(false)}>{request?.cancelLabel ?? "Cancel"}</Button>
          <Button
            autoFocus
            variant={request?.destructive ? "destructive" : "default"}
            className={request?.destructive ? "bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500" : undefined}
            onClick={() => settle(true)}
          >
            {request?.confirmLabel ?? "Confirm"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
