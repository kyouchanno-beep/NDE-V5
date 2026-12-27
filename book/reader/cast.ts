// Names are entry points for reading. No identity, affinity, knowledge or
// obligation can be inferred from these indexes.
export type Cast = {
  people: { name: string; turns: string[]; threads: number[] }[]
  pairs: { a: string; b: string; turns: string[] }[]
}
