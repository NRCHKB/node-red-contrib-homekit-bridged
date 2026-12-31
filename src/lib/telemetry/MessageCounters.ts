export class MessageCounters {
    private hapEvents = 0
    private flowMessages = 0
    private windowStartedAt = 0
    enabled = false

    constructor(private readonly now: () => number) {}

    configure(enabled: boolean) {
        if (this.enabled === enabled) return
        this.enabled = enabled
        this.reset()
    }
    reset() {
        this.hapEvents = this.flowMessages = 0
        this.windowStartedAt = this.now()
    }
    recordHapEvents(count = 1) {
        if (this.enabled && count > 0 && Number.isFinite(count))
            this.hapEvents += Math.floor(count)
    }
    recordFlowMessage(count = 1) {
        if (this.enabled && count > 0 && Number.isFinite(count))
            this.flowMessages += Math.floor(count)
    }
    snapshot() {
        return {
            hapEvents: this.hapEvents,
            flowMessages: this.flowMessages,
            windowStartedAt: this.windowStartedAt,
        }
    }
}

// One optional callback per process. Existing HAP handlers own their own lifecycle.
export let recordFlowInput: (() => void) | undefined
export let recordHapRequest: (() => void) | undefined
function setHapRecorder(recorder?: () => void) {
    recordHapRequest = recorder
}

type Listener = (epoch: number) => void
const workers = new Set<Listener>()
let generation = 0
export let activeEpoch = 0
export function setActiveCounters(counters?: MessageCounters) {
    if (!activeEpoch && !counters?.enabled) return
    activeEpoch = counters?.enabled ? ++generation : 0
    recordFlowInput = activeEpoch
        ? () => counters?.recordFlowMessage()
        : undefined
    setHapRecorder(activeEpoch ? () => counters?.recordHapEvents() : undefined)
    for (const update of workers) update(activeEpoch)
}

export function followRateConsent(update: Listener) {
    workers.add(update)
    if (activeEpoch) update(activeEpoch)
    return () => workers.delete(update)
}

export class WorkerCounters {
    private timer?: NodeJS.Timeout
    private count = 0
    private epoch = 0
    constructor(
        private readonly send: (epoch: number, count: number) => void
    ) {}

    configure(epoch: number) {
        clearInterval(this.timer)
        this.epoch = epoch
        this.count = 0
        setHapRecorder(undefined)
        if (!epoch) return
        setHapRecorder(() => {
            this.count++
        })
        this.timer = setInterval(() => this.flush(), 60000)
        this.timer.unref()
    }
    flush() {
        if (!this.count) return
        const count = this.count
        this.count = 0
        this.send(this.epoch, count)
    }
}
