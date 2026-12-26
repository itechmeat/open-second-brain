/** Preload for a hook run in a child process: the module of its audit lines cannot be loaded. */
Bun.plugin({
  name: "no-audit",
  setup(build) {
    build.onLoad({ filter: /[\\/]hooks[\\/]lib[\\/]capture-audit\.ts$/ }, () => {
      throw new Error("the checkout was replaced");
    });
  },
});
