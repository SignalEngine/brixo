// What he calls the assistant (Settings). Kept on the device so the first paint already has it.
const KEY = 'assistant_name'
const read = (): string | null => { try { return localStorage.getItem(KEY) } catch { return null } }
let name = read() || 'Brixo'

export const botName = (): string => name
export const setBotName = (n: string): void => {
  name = n
  try { localStorage.setItem(KEY, n) } catch { /* the setting still comes from the server on load */ }
}
