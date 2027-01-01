import { HOUR_MS, STARTUP_JITTER_MAX_MS, STARTUP_JITTER_MIN_MS } from './types'
export class Scheduler {
    constructor(
        private readonly randomFn: () => number,
        private readonly sendIfDue: () => Promise<boolean>
    ) {}
    private startupTimer?: NodeJS.Timeout
    private intervalTimer?: NodeJS.Timeout
    start() {
        this.stop()

        const jitter =
            STARTUP_JITTER_MIN_MS +
            Math.floor(
                this.randomFn() *
                    (STARTUP_JITTER_MAX_MS - STARTUP_JITTER_MIN_MS)
            )
        this.startupTimer = setTimeout(() => {
            this.startupTimer = undefined
            void this.sendIfDue()
        }, jitter)
        this.startupTimer.unref?.()

        this.intervalTimer = setInterval(() => {
            void this.sendIfDue()
        }, HOUR_MS)
        this.intervalTimer.unref?.()
    }

    stop() {
        if (this.startupTimer) {
            clearTimeout(this.startupTimer)
            this.startupTimer = undefined
        }
        if (this.intervalTimer) {
            clearInterval(this.intervalTimer)
            this.intervalTimer = undefined
        }
    }
}
