// Reader-facing automatic or corrected text. All sources stay with the compiler.
export type Portrait = {
  name:string
  intro:string[]
  together:string[]
  memories:{title:string;text:string;chapter?:number;anchor?:string}[]
}
export type Portraits = { floor:number; people:Portrait[] }
