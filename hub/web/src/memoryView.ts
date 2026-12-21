export type MemoryFact = { id: number; at: string; text: string }
export const NO_MEMORY = 'Nothing yet. Tell Brixo a fact and tap Remember.'
export const forgetLabel = (text: string): string => `Forget: ${text}`
