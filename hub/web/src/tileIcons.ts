import type { TileId } from './homeView'

// Icon paths from the approved home canvas (A-Tiles-Life / A-Tiles-Work).
export const ICON: Record<TileId, string> = {
  food: 'M7 3v8a3 3 0 0 0 3 3v7M7 3v5M10 3v5M4 3v5a3 3 0 0 0 3 3M17 3c-2 2-3 5-3 8s1 3 3 3v7',
  sleep: 'M20 14A8 8 0 1 1 10 4a6.5 6.5 0 0 0 10 10z',
  water: 'M10 2h4v3l2 3v12a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V8l2-3zM8 13h8',
  today: 'M4 12l5 5L20 6',
  reminders: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4',
  spa: 'M3 17c2-2 4-2 6 0s4 2 6 0 4-2 6 0M8 12c-1-2 1-3 0-5s1-2 0-3M14 12c-1-2 1-3 0-5s1-2 0-3',
  hoover: 'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', // a round robot seen from above
  heaters: 'M7 4v16M12 4v16M17 4v16M4 20h16', // panel heater fins
  music: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z', // a pair of notes
  mail: 'M3 6h18v12H3zM3 7l9 7 9-7',
  russian: 'M4 5h16v11H10l-5 4v-4H4z', // a speech bubble
  read: 'M12 6c-2-2-5-2-8-2v15c3 0 6 0 8 2 2-2 5-2 8-2V4c-3 0-6 0-8 2zM12 6v15',
  engineer: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9', // a cube
  history: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', // a calendar: Work has the clock
  focus: 'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l2 2M9 2h6',
  tasks: 'M4 12l5 5L20 6',
  hours: 'M5 20V10M12 20V4M19 20v-7',
  sessions: 'M4 5h16v14H4zM8 10l3 2-3 2M13 15h3',
}
