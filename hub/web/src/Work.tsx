import { useState } from 'preact/hooks'
import type { VNode } from 'preact'
import { idleTarget, nextUp, workDone, type ScreenProps } from './screen'
import { cardsFor, WORK_PAGES, type WorkTile } from './homeView'
import { BuildTimeCard } from './cards/BuildTimeCard'
import { PcCard } from './cards/PcCard'
import { LaptopCard } from './cards/LaptopCard'
import { StackCard } from './cards/StackCard'
import { BreakCard } from './cards/BreakCard'
import { ClockCard } from './cards/ClockCard'
import { DoneForToday } from './cards/DoneForToday'
import { LaneBars } from './cards/LaneBars'
import { EnergyCard } from './cards/EnergyCard'
import { ImportantCard } from './cards/ImportantCard'
import { MailCard } from './cards/MailCard'
import { Spine } from './cards/Spine'
import { Upcoming } from './cards/Upcoming'
import { TaskList } from './cards/TaskList'

// What the idle clock is set to. null = the app's pick (lane furthest behind).
export type Pick = { lane: 'client' | 'own'; taskId: number | null } | null

export function Clock(p: ScreenProps & { pick: Pick; onPick: (k: Pick) => void; desk?: boolean }) {
  const [stopOpen, setStopOpen] = useState(false)
  const { today, running, ended } = p
  if (ended?.phase === 'break') return <BreakCard endAt={ended.endAt} breakMin={p.breakMin} item={today.breakItem} onBack={p.act.backToWork} />
  const { lane, task: idleTask } = idleTarget(today, p.pick)
  const current = running ? today.blocksToday.find((b) => b.id === running.id) : undefined
  const task = running ? today.tasks.find((t) => t.id === running.taskId) : idleTask
  return (
    <ClockCard
      desk={p.desk} running={running} popping={ended?.phase === 'pop'} focusMin={p.focusMin} idleLane={lane}
      onLane={(l) => p.onPick({ lane: l, taskId: null })}
      title={running ? (current?.title ?? task?.title ?? 'Focus block') : (idleTask?.title ?? (lane === 'own' ? 'Own project time' : 'Client time'))}
      firstStep={task?.firstStep ?? null}
      stopOpen={stopOpen} onToggleStop={() => setStopOpen(!stopOpen)}
      onStart={() => { p.onPick(null); p.act.startBlock(lane, idleTask?.id) }}
      onStop={(completed) => { setStopOpen(false); p.act.stopBlock(running!.id, completed) }}
    />
  )
}

// A Work page is the cards its tile owns (WORK_PAGES lists them); a new card is one more entry in both.
type WorkProps = ScreenProps & { pick: Pick; onPick: (k: Pick) => void; finishedHere: boolean; openFocus: () => void }

const CARDS: Record<string, (p: WorkProps) => VNode | null> = {
  energy: (p) => <EnergyCard energy={p.today.energy} onSaved={() => void p.act.reload()} />,
  important: (p) => <ImportantCard tasks={p.today.tasks} showLane doneIds={p.doneIds} onToggle={p.act.toggleTask} />,
  clock: (p) => <Clock {...p} />,
  lanes: (p) => <LaneBars lanes={p.today.lanes} targets={p.today.targets}
    live={p.running?.lane && p.running.lane !== 'fun' ? { lane: p.running.lane, min: Math.floor((Date.now() - Date.parse(p.running.startedAt)) / 60_000) } : undefined} />,
  upcoming: (p) => <Upcoming side="work" items={p.today.reminders} onEdit={(r) => p.act.edit({ kind: 'reminder', reminder: r })} onDrop={p.act.dropReminder} />,
  mail: () => <MailCard side="work" />,
  spine: (p) => <Spine blocks={p.today.blocksToday} runningId={p.running?.id ?? null} breakId={p.ended?.phase === 'break' ? p.ended.block.id : null} />,
  tasks: (p) => <TaskList tasks={p.today.tasks} grouped doneIds={p.doneIds} onToggle={p.act.toggleTask} onDrop={p.act.dropTask} onMove={p.act.moveTask} onPin={p.act.pinTask} onImportant={p.act.importantTask} onBreak={p.act.breakTask}
    onEdit={(t) => p.act.edit({ kind: 'task', task: t })}
    onPick={p.running || workDone(p.today) ? undefined : (t) => { p.onPick({ lane: t.lane ?? nextUp(p.today).lane, taskId: t.id }); p.openFocus() }} />,
  buildtime: (p) => <BuildTimeCard onRan={p.act.reload} />,
  pc: (p) => <PcCard onSaved={() => void p.act.reload()} />,
  laptop: () => <LaptopCard />,
  stack: () => <StackCard />,
}

export { workDone }

export function WorkPage(p: WorkProps & { tile: WorkTile }) {
  // Day met and no block running: Focus shows the done layout instead of the clock.
  if (p.tile === 'focus' && workDone(p.today) && !p.today.running) {
    return <>
      {CARDS.energy(p)}
      <ImportantCard tasks={p.today.tasks} showLane doneIds={p.doneIds} onToggle={p.act.toggleTask} />
      {p.ended?.phase === 'break'
        ? <BreakCard endAt={p.ended.endAt} breakMin={p.breakMin} item={p.today.breakItem} onBack={p.act.backToWork} />
        : <DoneForToday lanes={p.today.lanes} blocksDone={p.today.blocksToday.filter((b) => b.completed).length} xpToday={p.today.xpToday} flash={p.finishedHere} />}
    </>
  }
  return <>{cardsFor(WORK_PAGES[p.tile], p.features).map((id) => { const C = CARDS[id]; return <C key={id} {...p} /> })}</>
}
