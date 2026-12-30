// Static hosts also serve the app as .../index.html, which has no route of its own.
export const reroute = ({ url }) => url.pathname.replace(/\/index\.html$/, "/");
