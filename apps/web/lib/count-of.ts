/** A count with the noun that agrees with it: "1 still", "2 stills", "0 stills". */
export function countOf(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}
