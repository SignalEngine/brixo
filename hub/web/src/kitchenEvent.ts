// Shopping's Got it moves a row into the kitchen; this tells the Kitchen card to reload without a page refresh.
export const KITCHEN_EVENT = 'hub:kitchen'
export const kitchenChanged = () => window.dispatchEvent(new Event(KITCHEN_EVENT))
export function onKitchenChanged(fn: () => void): () => void {
  window.addEventListener(KITCHEN_EVENT, fn)
  return () => window.removeEventListener(KITCHEN_EVENT, fn)
}
