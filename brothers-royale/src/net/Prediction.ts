import { isValidPlayerInput } from '@shared/inputValidation';
import type { PlayerInput } from '@shared/types';

/** Lo mínimo que necesita la reconciliación de una simulación. */
export interface Predictable<S> {
  snapshot(): S;
  restore(s: S): void;
  step(input: PlayerInput, dt: number, replaying?: boolean): void;
}

/** Búfer circular de entradas aún no confirmadas por el servidor. */
export class InputHistory {
  private readonly buf: (PlayerInput | undefined)[];
  private head = 0;
  private count = 0;

  constructor(readonly capacity = 128) {
    this.buf = new Array<PlayerInput | undefined>(capacity);
  }

  push(input: PlayerInput): void {
    this.buf[(this.head + this.count) % this.capacity] = input;
    if (this.count < this.capacity) this.count++;
    else this.head = (this.head + 1) % this.capacity; // se descarta la más antigua
  }

  /** Descarta todas las entradas con seq <= ackSeq. */
  acknowledge(ackSeq: number): void {
    while (this.count > 0 && (this.buf[this.head]?.seq ?? Infinity) <= ackSeq) {
      this.buf[this.head] = undefined;
      this.head = (this.head + 1) % this.capacity;
      this.count--;
    }
  }

  get size(): number {
    return this.count;
  }

  *pending(): Generator<PlayerInput> {
    for (let i = 0; i < this.count; i++) {
      const v = this.buf[(this.head + i) % this.capacity];
      if (v) yield v;
    }
  }
}

/**
 * Predicción del lado del cliente con reconciliación (para ColyseusSession):
 *  1. cada tick: guardar la entrada, simular localmente y enviarla al servidor;
 *  2. al llegar el estado autoritativo (con lastProcessedSeq): restaurarlo y
 *     volver a aplicar las entradas que el servidor aún no ha procesado.
 */
export class PredictionController<S> {
  readonly history: InputHistory;
  private lastPredictedSeq = -1;
  private lastAckSeq=-1;
  /** Fase 17.1: estado predicho tras cada entrada (anillo por seq) y reconciliaciones evitadas. */
  private readonly predicted: { seq: number; state: S | null }[];
  skipped = 0;
  replayed = 0;
  replayTicks=0;

  constructor(
    private readonly sim: Predictable<S>,
    private readonly dt: number,
    capacity = 128,
    /** Si el estado autoritativo coincide con el predicho, no se restaura ni se re-simula. */
    private readonly same: ((predicted: S, authoritative: S) => boolean) | null = null,
  ) {
    this.history = new InputHistory(capacity);
    this.predicted = Array.from({ length: capacity }, () => ({ seq: -1, state: null }));
  }

  /** Aplica localmente una entrada nueva (predicción). */
  predict(input: PlayerInput): void {
    if (!isValidPlayerInput(input, this.lastPredictedSeq)) return;
    const accepted = { ...input };
    this.history.push(accepted);
    this.lastPredictedSeq = accepted.seq;
    this.sim.step(accepted, this.dt);
    if (this.same) { const slot = this.predicted[accepted.seq % this.predicted.length]!; slot.seq = accepted.seq; slot.state = this.sim.snapshot(); }
  }

  /** Corrige con el estado del servidor y re-simula lo pendiente. Devuelve cuántos ticks re-simuló. */
  reconcile(authoritative: S, lastProcessedSeq: number): number {
    if(!Number.isSafeInteger(lastProcessedSeq)||lastProcessedSeq<0||lastProcessedSeq<this.lastAckSeq)return 0;
    this.lastAckSeq=lastProcessedSeq;
    this.lastPredictedSeq=Math.max(this.lastPredictedSeq,lastProcessedSeq);
    this.history.acknowledge(lastProcessedSeq);
    const slot = this.same ? this.predicted[((lastProcessedSeq % this.predicted.length) + this.predicted.length) % this.predicted.length] : undefined;
    if (slot && slot.seq === lastProcessedSeq && slot.state && this.same!(slot.state, authoritative)) { this.skipped++; return 0; }
    this.replayed++;
    this.sim.restore(authoritative);
    if(slot){slot.seq=lastProcessedSeq;slot.state=this.sim.snapshot();}
    let n = 0;
    for (const input of this.history.pending()) {
      this.sim.step(input, this.dt, true);
      if(this.same){const slot=this.predicted[input.seq%this.predicted.length]!;slot.seq=input.seq;slot.state=this.sim.snapshot();}
      n++;
    }
    this.replayTicks+=n;
    return n;
  }
}
