// The three desk-bubble switches in Settings (fix 6): the setting key, its label and its one-line hint.
export const BUBBLE_HEADING = 'Desk bubbles'
export const BUBBLE_SETTINGS = [
  { key: 'bubbles', label: 'Speech bubbles', hint: 'Brixo asks or remarks on the desk screen while you are there.' },
  { key: 'bubble_beep', label: 'Bubble beep', hint: 'A short two-note beep when a new bubble appears.' },
  { key: 'bubble_comments', label: 'Bubble remarks', hint: 'The short remarks with no question. Questions stay on.' },
] as const
