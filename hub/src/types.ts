export type Side = 'work' | 'life'
export type Lane = 'client' | 'own' | 'fun' | null
export type LogKind = 'habit' | 'metric' | 'meal' | 'note' | 'reading' | 'water' | 'people'

export interface Task {
  id: number
  title: string
  side: Side
  lane: Lane
  status: 'open' | 'done' | 'dropped'
  estMinutes: number | null
  firstStep: string | null
  createdAt: string
  doneAt: string | null
  pinnedDay: string | null
  parentId: number | null
  important: boolean
}

export interface LogEntry {
  id: number
  kind: LogKind
  side: Side
  name: string
  value: number | null
  unit: string | null
  kcal: number | null
  alcoholUnits?: number | null
  proteinG: number | null
  carbsG: number | null
  fatG: number | null
  photoPath: string | null
  raw: string
  at: string
}

export interface Block {
  id: number
  taskId: number | null
  side: Side
  lane: Lane
  plannedMin: number
  startedAt: string
  endedAt: string | null
  completed: boolean
  notified: boolean
}
