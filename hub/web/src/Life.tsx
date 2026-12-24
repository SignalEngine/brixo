import type { VNode } from 'preact'
import { sleepHours } from './recoveryView'
import type { ScreenProps } from './screen'
import { cardsFor, LIFE_PAGES, type LifeTile } from './homeView'
import { BooksCard } from './cards/BooksCard'
import { DailyCard } from './cards/DailyCard'
import { EveningCard } from './cards/EveningCard'
import { ReadingCard } from './cards/ReadingCard'
import { EnergyCard } from './cards/EnergyCard'
import { FunCard } from './cards/FunCard'
import { ImportantCard } from './cards/ImportantCard'
import { Habits } from './cards/Habits'
import { LifeRings } from './cards/LifeRings'
import { RecoveryCard } from './cards/RecoveryCard'
import { MailCard } from './cards/MailCard'
import { Meals } from './cards/Meals'
import { KitchenCard } from './cards/KitchenCard'
import { ShoppingCard } from './cards/ShoppingCard'
import { BasketCard } from './cards/BasketCard'
import { CinemaCard } from './cards/CinemaCard'
import { SpaCard, SpaCheck } from './cards/SpaCard'
import { WaterCard } from './cards/WaterCard'
import { Upcoming } from './cards/Upcoming'
import { TaskList } from './cards/TaskList'
import { HistoryPage } from './cards/HistoryPage'
import { HooverCard } from './cards/HooverCard'
import { HeaterCard } from './cards/HeaterCard'
import { SpotifyCard } from './cards/SpotifyCard'
import { LightsCard } from './cards/LightsCard'
import { RussianCard } from './cards/RussianCard'
import { EngineerCard } from './cards/EngineerCard'

const CARDS: Record<string, (p: ScreenProps) => VNode | null> = {
  energy: (p) => <EnergyCard energy={p.today.energy} onSaved={() => void p.act.reload()} />,
  evening: (p) => <EveningCard evening={p.today.evening} />,
  daily: (p) => <DailyCard dailies={p.today.dailies ?? []} total={p.today.dailiesTotal ?? 0} fun={p.today.fun} reload={p.act.reload} />,
  important: (p) => <ImportantCard tasks={p.today.tasks} showLane={false} doneIds={p.doneIds} onToggle={p.act.toggleTask} />,
  spa: (p) => p.today.spa ? <SpaCard spa={p.today.spa} reload={p.act.reload} /> : <div class="card">No spa reading yet.<SpaCheck reload={p.act.reload} /></div>,
  hoover: () => <HooverCard />,
  heaters: () => <HeaterCard />,
  music: () => <SpotifyCard />,
  lights: () => <LightsCard />,
  russian: () => <RussianCard />,
  engineer: () => <EngineerCard />,
  cinema: (p) => <CinemaCard cinema={p.today.cinema} reload={p.act.reload} />,
  fun: (p) => p.today.fun ? <FunCard fun={p.today.fun} focusRunning={!!p.today.running && p.today.running.lane !== 'fun'} reload={p.act.reload} /> : null,
  rings: (p) => {
    const sleep = p.today.logs.filter((l) => l.kind === 'metric' && /sleep/i.test(l.name)).at(-1)
    return <LifeRings kcal={p.today.kcalToday} target={p.today.kcalTarget ?? null} sleepH={sleepHours(p.today.night, sleep?.value, p.today.napMin)} alcohol={p.today.alcohol} workouts={p.today.exercise} protein={p.today.protein} fuelWeek={p.today.fuelWeek} body={p.today.body} />
  },
  water: (p) => <WaterCard water={p.today.water} reload={p.act.reload} />,
  recovery: (p) => <RecoveryCard today={p.today} reload={p.act.reload} />,
  upcoming: (p) => <Upcoming side="life" items={p.today.reminders} onEdit={(r) => p.act.edit({ kind: 'reminder', reminder: r })} onDrop={p.act.dropReminder} />,
  mail: (p) => <MailCard side="life" />,
  meals: (p) => <Meals meals={p.today.logs.filter((l) => l.kind === 'meal')} kcal={p.today.kcalToday} onRemove={p.act.removeLog} onEdit={(l) => p.act.edit({ kind: 'log', log: l })} />,
  kitchen: () => <KitchenCard />,
  shopping: () => <ShoppingCard />,
  basket: () => <BasketCard />,
  history: () => <HistoryPage />,
  books: (p) => <BooksCard log={{ rows: p.today.logs.filter((l) => l.kind === 'reading'), onEdit: (l) => p.act.edit({ kind: 'log', log: l }), onRemove: p.act.removeLog }} />,
  reading: (p) => p.today.reading ? <ReadingCard reading={p.today.reading} logs={p.today.logs.filter((l) => l.kind === 'reading')} reload={p.act.reload} onRemove={p.act.removeLog} onEdit={(l) => p.act.edit({ kind: 'log', log: l })} /> : null,
  habits: (p) => <Habits entries={p.today.logs.filter((l) => l.kind === 'habit' || l.kind === 'metric')} onRemove={p.act.removeLog} onEdit={(l) => p.act.edit({ kind: 'log', log: l })} />,
  tasks: (p) => <TaskList tasks={p.today.tasks} grouped={false} doneIds={p.doneIds} onToggle={p.act.toggleTask} onDrop={p.act.dropTask} onMove={p.act.moveTask} onImportant={p.act.importantTask} onEdit={(t) => p.act.edit({ kind: 'task', task: t })} />,
}

export function LifePage(p: ScreenProps & { tile: LifeTile }) {
  return <>{cardsFor(LIFE_PAGES[p.tile], p.features).map((id) => { const C = CARDS[id]; return <C key={id} {...p} /> })}</>
}
