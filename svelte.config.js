import adapter from "@sveltejs/adapter-static";

/** @type {import("@sveltejs/kit").Config} */
export default {
  kit: {
    // Relative asset URLs (Kit's default) let the same build run at a domain root and under
    // https://houndry.github.io/barbet-web/, so no `paths.base` is set.
    adapter: adapter(),
    // Versions the unhashed files in static/ (cache-store.js and the classic workers) per deploy. Local
    // builds use Kit's default, the build time; this file is evaluated more than once per build, so a
    // timestamp taken here would differ between the HTML and the scripts.
    version: { name: process.env.GITHUB_SHA?.slice(0, 12) },
  },
};
