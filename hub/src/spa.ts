// Not part of this copy: the spa extra is left out. Same names, nothing happens.
export interface Spa { headcount: number; checkedAt: string; updatedAt: string; busyness: string | null; temps: string[]; nextHour: string | null; forecast: string[]; today: { t: string; hc: number }[] }
export const SPA_CHECK_PATH = ''
export function readSpa(_day: string): Spa | null { return null }
export async function checkSpa(): Promise<void> { /* left out of this copy */ }
