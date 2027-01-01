import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { Accessory, Characteristic } from '@homebridge/hap-nodejs'
import { EveHistoryData } from './hap'

// Only the public host capabilities used by this package.
type Context = {
    accessory: Accessory
    config?: Partial<typeof defaults>
    runtime?: {
        readonly closing: boolean
        storagePath(): string
        error(message: string): void
        warn(message: string): void
        register(hooks: {
            servicesChanged: () => void
            unavailable: (characteristic: Characteristic) => void
            input: (command: unknown, signal: AbortSignal) => unknown
            admin: (value: unknown) => unknown
            detach: () => Promise<void>
        }): void
    }
}

import { expose, type Profile, profiles } from './protocol'
import { type Mapping, Sampler } from './sampling'
import { History, integer, now } from './store'

const defaults = {
    profile: 'weather',
    mapping: '{}',
    interval: 600,
    policy: 'timeout',
    timeout: 1800,
    days: 30,
    limit: 10000,
}
const profileLabels: Record<Profile, string> = {
    weather: 'Weather',
    energy: 'Energy',
    room: 'Room (CO₂)',
    room2: 'Room 2 (VOC)',
    door: 'Door',
    motion: 'Motion',
    switch: 'Switch',
    aqua: 'Aqua',
    thermo: 'Thermo',
}
const policies = {
    timeout: 'Reuse until timeout',
    hold: 'Keep last reading',
    fresh: 'Require a fresh reading',
}
const periodic = ['weather', 'room', 'room2', 'thermo']
const withReadings = [...periodic, 'energy', 'aqua']
const options = (labels: Record<string, string>) =>
    Object.entries(labels).map(([value, label]) => ({ value, label }))
export const metadata = {
    id: 'nrchkb-eve-history:eve-history',
    packageName: 'nrchkb-eve-history',
    pluginName: 'eve-history',
    displayName: 'Eve History (experimental)',
    version: '0.1.0',
    author: 'NRCHKB',
    description:
        'Record accessory measurements for Eve. One profile per accessory.',
    attachment: 'inline' as const,
    multipleInstances: false,
    capabilities: { commands: true, experimental: ['Eve History'] },
    editor: {
        defaultConfig: defaults,
        actions: {
            itemsKey: 'records',
            title: 'Statistics and Management',
            description:
                'These actions use deployed history. Import and Reset take effect immediately, even if you cancel this edit.',
            buttons: [
                { action: 'stats', label: 'Refresh' },
                { action: 'export', label: 'Export', file: 'download' },
                {
                    action: 'import',
                    label: 'Import',
                    file: 'upload',
                    confirm:
                        'Merge into deployed history and replace matching timestamps?',
                },
                {
                    action: 'reset',
                    label: 'Reset',
                    destructive: true,
                    confirm:
                        'Clear all deployed history for this accessory profile?',
                },
            ],
        },
        sections: [
            {
                title: 'General',
                description:
                    'Choose a history profile and its measurement sources.',
                fields: [
                    {
                        path: 'profile',
                        label: 'Profile',
                        icon: 'fa-list',
                        type: 'select',
                        options: options(profileLabels),
                    },
                    {
                        path: 'mapping',
                        label: 'Mapping (JSON)',
                        icon: 'fa-code',
                        description:
                            'Leave {} for automatic characteristic matching.',
                        type: 'textarea',
                    },
                ],
            },
            {
                title: 'Sampling',
                description:
                    'Energy uses a fixed 600-second interval. Door, Motion, Switch and Aqua record state changes.',
                fields: [
                    {
                        path: 'interval',
                        label: 'Sampling Interval (seconds)',
                        icon: 'fa-clock-o',
                        visibleWhen: { profile: periodic },
                        type: 'number',
                    },
                    {
                        path: 'policy',
                        label: 'Stale Data Policy',
                        icon: 'fa-refresh',
                        visibleWhen: { profile: withReadings },
                        type: 'select',
                        options: options(policies),
                    },
                    {
                        path: 'timeout',
                        label: 'Timeout (seconds)',
                        icon: 'fa-hourglass-end',
                        visibleWhen: {
                            profile: withReadings,
                            policy: ['timeout', 'fresh'],
                        },
                        type: 'number',
                    },
                ],
            },
            {
                title: 'Storage',
                description:
                    'The oldest records expire when either limit is reached.',
                fields: [
                    {
                        path: 'days',
                        label: 'Retention (days)',
                        icon: 'fa-calendar',
                        type: 'number',
                    },
                    {
                        path: 'limit',
                        label: 'Maximum Records',
                        icon: 'fa-database',
                        type: 'number',
                    },
                ],
            },
        ],
    },
}
export const factory = {
    async attach({ accessory, config, runtime }: Context) {
        if (!runtime)
            throw Error('Eve History requires plugin lifecycle support')
        if (accessory.services.some((s) => s.UUID === EveHistoryData.UUID))
            throw Error('Only one Eve History instance per accessory')
        const c = { ...defaults, ...config }
        if (
            !Object.hasOwn(profiles, c.profile) ||
            !Object.keys(policies).includes(c.policy)
        )
            throw Error('Invalid Eve History profile or policy')
        const profile = c.profile as Profile
        const mapping: Mapping = JSON.parse(c.mapping || '{}')
        if (
            !mapping ||
            typeof mapping !== 'object' ||
            Array.isArray(mapping) ||
            Object.entries(mapping).some(
                ([k, v]) =>
                    !profiles[profile].slice(1).includes(k) ||
                    !v ||
                    typeof v !== 'object' ||
                    !Object.keys(v).length ||
                    Object.entries(v).some(
                        ([key, val]) =>
                            !['service', 'characteristic'].includes(key) ||
                            typeof val !== 'string' ||
                            !val
                    )
            )
        )
            throw Error('Invalid Eve History mapping')
        const id = createHash('sha256').update(accessory.UUID).digest('hex')
        const history = new History(
            join(
                runtime.storagePath(),
                'history',
                id + '-' + profile + '.json'
            ),
            profile,
            integer(c.days, 1, 36500),
            integer(c.limit, 1, 65534)
        )
        const sampler = new Sampler(
            history,
            profile === 'energy' ? 600 : integer(c.interval, 1, 86400),
            c.policy,
            integer(c.timeout, 1, 31536000),
            (message) => runtime.warn(message)
        )
        await history.open()
        if (
            runtime.closing ||
            accessory.services.some((s) => s.UUID === EveHistoryData.UUID)
        )
            throw Error('Eve History attachment cancelled')
        const service = new EveHistoryData()
        history.changed = expose(service, profile, c.limit, () => history.state)
        history.changed(false)
        const bind = () => sampler.bind(accessory, mapping)

        let timer: NodeJS.Timeout | undefined
        runtime.register({
            servicesChanged: bind,
            unavailable: (c) => sampler.unavailable(c),
            input: (command, signal) => history.command(command, signal),
            admin: (input) => manage(history, input),
            async detach() {
                clearInterval(timer)
                sampler.close()
                if (accessory.services.includes(service))
                    accessory.removeService(service)
                await history.flush()
            },
        })
        accessory.addService(service)
        let lastFlush = now()
        timer = setInterval(() => {
            const time = now()
            sampler.tick(time)
            if (time - lastFlush >= 10) {
                lastFlush = time
                history.prune()
                history.flush().catch((e) => runtime.error(String(e)))
            }
        }, 1000)
        timer.unref()
        return service
    },
}

async function manage(history: History, input: unknown) {
    const { action, confirm, data, offset } = input as {
        action: string
        confirm?: boolean
        data?: { profile: string; records: unknown[] }
        offset?: number
    }
    if (action === 'export') {
        const page = await history.command({ export: { offset } })
        if (!('records' in page)) throw Error('Export unavailable')
        return {
            filename: 'eve-' + history.profile + '.json',
            revision: page.first,
            total: page.total,
            items: page.records,
            attributes: { profile: history.profile },
        }
    }
    if (action === 'import') {
        if (
            confirm !== true ||
            data?.profile !== history.profile ||
            !Array.isArray(data.records)
        )
            throw Error('Incompatible or unconfirmed import')
        await history.command({ import: data.records })
    } else if (action === 'reset') await history.command({ reset: { confirm } })
    else if (action !== 'stats') throw Error('Unknown editor action')
    const stats = await history.command({ stats: true })
    if (!('count' in stats) || stats.bytes === undefined)
        throw Error('Statistics unavailable')
    const date = (time?: number) =>
        time
            ? new Date(time * 1000).toISOString().slice(0, 19).replace('T', ' ')
            : '—'
    return {
        rows: {
            'Deployed profile': profileLabels[history.profile],
            'History records': String(stats.count),
            'Storage size':
                stats.bytes < 1024
                    ? stats.bytes + ' bytes'
                    : (stats.bytes / 1024).toFixed(1) + ' KiB',
            'Oldest (UTC)': date(stats.oldest),
            'Latest (UTC)': date(stats.newest),
        },
        message: [
            stats.profile,
            stats.count + ' records',
            stats.bytes + ' bytes on disk',
            date(stats.oldest) + ' – ' + date(stats.newest) + ' UTC',
        ].join(' · '),
    }
}
