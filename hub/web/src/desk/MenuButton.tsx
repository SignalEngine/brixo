// The one way out of a game screen: the corner button on every game panel (it stops the game and opens the menu). Called as a function,
// so each panel's tree holds a plain button.
export const menuButton = (onMenu: () => void) => <button type="button" class="desk-ttt-stop" aria-label="Open the menu" onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); onMenu() }}>Menu</button>

// In its place when the phone cannot open the menu: it only closes the card.
export const closeButton = (onClose: () => void) => <button type="button" class="desk-ttt-stop" aria-label="Close the card" onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); onClose() }}>Close</button>

// In Menu's place on the recipe when the phone cannot open the menu: it takes the recipe off the screen (it keeps running).
export const hideButton = (onHide: () => void) => <button type="button" class="desk-ttt-stop" aria-label="Hide the recipe" onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); onHide() }}>Hide</button>
