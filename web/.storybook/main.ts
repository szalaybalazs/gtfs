import type { StorybookConfig } from '@storybook/react-vite'

const LIVE = 'https://budapestgone.com'

const config: StorybookConfig = {
  stories: ['../src/stories/**/*.stories.@(ts|tsx)'],
  framework: '@storybook/react-vite',
  addons: [],
  core: { disableTelemetry: true },
  // The timetable and the live times for stories that plan (Saved places): Storybook leaves out the dev server's own proxy
  viteFinal: (vite) => ({
    ...vite,
    plugins: [
      ...(vite.plugins ?? []),
      {
        name: 'live-schedule',
        configureServer: (server) =>
          void server.middlewares.use(async (req, res, next) => {
            if (req.method !== 'GET' || !/^\/(schedule\/|realtime)/.test(req.url ?? '')) return next()
            try {
              const answer = await fetch(LIVE + req.url)
              res.statusCode = answer.status
              for (const h of ['content-type', 'cache-control']) if (answer.headers.get(h)) res.setHeader(h, answer.headers.get(h)!)
              res.end(Buffer.from(await answer.arrayBuffer()))
            } catch (e) {
              next(e)
            }
          }),
      },
    ],
  }),
}
export default config
