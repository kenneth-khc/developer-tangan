export const today = () => new Date().toISOString().slice(0, 10)
export const dateLabel = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" })
export const safeUrl = (url: string) => (/^https?:\/\//i.test(url || "") ? url : "")
