import type { Form } from './cards/AddSheet'
import type { TileId } from './homeView'

export interface PlusFor { label: string; form?: Form; water?: true }

// The bottom-right + adds what fits the open page. null = plain + and the full sheet.
export const plusFor = (page: TileId | null): PlusFor | null => {
  switch (page) {
    case 'food': return { label: 'Meal', form: 'meal' }
    case 'reminders': return { label: 'Reminder', form: 'reminder' }
    case 'today': case 'tasks': case 'focus': return { label: 'Task', form: 'task' }
    case 'hours': case 'sessions': return { label: 'Time', form: 'time' }
    case 'water': return { label: 'Glass', water: true }
    default: return null
  }
}
