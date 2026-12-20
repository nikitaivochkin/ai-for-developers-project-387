export default {
  id: "no-retry",
  async setup(ctx) {
    await ctx.session.hook("retry", event => { event.decision = { retry: false } })
  },
}
