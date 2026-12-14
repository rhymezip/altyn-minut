import type { Cases, SimulationInfo } from './cases.js';
import { brigades, type Actor, type VolunteerStatus } from './model.js';
import { computeTick } from './simulation.js';

export interface SimulatorOptions { tickMs?: number; timeScale?: number }
type Run = { speed: number; running: boolean };

/**
 * Server-side demo movement ticker (concept demo steps 4 to 6). One unref'd interval serves every running case.
 * Each tick is one write transaction followed by a snapshot publish. Any error stops only that case's simulation.
 * `timeScale` multiplies simulated seconds per tick so tests can finish in milliseconds; production keeps 1.
 */
export class Simulator {
  private readonly runs = new Map<string, Run>();
  private timer: NodeJS.Timeout | undefined;
  private inflight: Promise<void> = Promise.resolve();
  private disposed = false;
  private ticking = false;
  readonly tickMs: number;
  private readonly timeScale: number;

  constructor(
    private readonly write: <T>(run: (cases: Cases) => Promise<T>) => Promise<T>,
    private readonly publish: () => void,
    options: SimulatorOptions = {},
  ) {
    this.tickMs = options.tickMs ?? 1000;
    this.timeScale = options.timeScale ?? 1;
  }

  /** Case-level view flag for dispatcher, patient and medic. Finished runs stay (running false) until the case closes or reset. */
  info = (id: string): SimulationInfo | undefined => this.runs.get(id);

  start(id: string, speed: number) {
    if (this.disposed) return;
    this.runs.set(id, { speed, running: true });
    this.timer ??= setInterval(() => {
      if (this.ticking) return;
      this.ticking = true;
      this.inflight = this.tickAll().finally(() => { this.ticking = false; });
    }, this.tickMs).unref();
  }

  /** Starts a finished run again at its speed (e.g. the crew leaves for hospital). No-op without a run. */
  resume(id: string) {
    const run = this.runs.get(id);
    if (run && !run.running) this.start(id, run.speed);
  }

  stop(id: string) {
    const run = this.runs.get(id);
    if (run) run.running = false;
    if (![...this.runs.values()].some(item => item.running)) this.clearTimer();
  }

  stopAll() {
    for (const run of this.runs.values()) run.running = false;
    this.runs.clear();
    this.clearTimer();
  }

  /** Test and diagnostics hook: running cases and whether the shared interval exists. */
  state() {
    return { running: [...this.runs.values()].filter(item => item.running).length, timer: this.timer !== undefined };
  }

  /** Clears all timers and waits for the tick in progress, so the database can be closed safely. */
  async dispose() {
    this.disposed = true;
    this.stopAll();
    await this.inflight;
  }

  private clearTimer() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async tickAll() {
    for (const [id, run] of [...this.runs]) {
      if (this.disposed || !run.running) continue;
      try {
        const result = await this.tick(id);
        if (result === 'gone') this.runs.delete(id);
        if (result !== 'running') this.stop(id);
      } catch (error) {
        console.error('Demo simulation stopped after an error:', error);
        this.stop(id);
      }
    }
  }

  /**
   * 'running' keeps going; 'finished' (everyone arrived) keeps the entry so views still say "simulation";
   * 'gone' (case closed, cancelled or deleted) drops the entry, since closed views never show it.
   */
  private async tick(id: string): Promise<'running' | 'finished' | 'gone'> {
    const run = this.runs.get(id);
    if (!run?.running) return 'finished';
    const outcome = await this.write(async (cases): Promise<'running' | 'finished' | 'gone'> => {
      const snapshot = await cases.simulationSnapshot(id);
      if (!snapshot) return 'gone';
      const result = computeTick({ ...snapshot, seconds: this.tickMs / 1000 * this.timeScale * run.speed });
      for (const move of result.moves) await cases.simulationMove(id, move.responder, move.point);
      for (const item of result.volunteerStatuses) {
        await cases.volunteerStatus({ id: item.actorId, role: 'volunteer' }, id, item.status as VolunteerStatus);
      }
      const brigade = brigades.find(item => item.id === snapshot.brigadeId);
      if (result.crewStatus && brigade) {
        const crew: Actor = { id: brigade.crew.driver, role: 'driver' };
        await cases.crewStatus(crew, id, result.crewStatus);
      }
      return result.finished ? 'finished' : 'running';
    });
    this.publish();
    // Re-check: a stop or reset may have happened while the transaction ran.
    return outcome === 'running' && !run.running ? 'finished' : outcome;
  }
}
