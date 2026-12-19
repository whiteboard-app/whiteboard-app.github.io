// Which commit the page was deployed from. This file says "none" here; the Pages workflow
// (.github/workflows/pages.yml) writes the deployed commit into its copy.
//
// Pure, tested headless.

/** @type {{commit: string, date: string} | null} */
export const BUILD = null;

export const REPO_URL = 'https://github.com/whiteboard-app/whiteboard-app.github.io';

/** The label for a build: its short commit and date, and where to see it. */
export function versionLabel(build = BUILD) {
  if (!build || !/^[0-9a-f]{7,40}$/.test(build.commit ?? '')) return { text: 'development version', href: REPO_URL };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(build.date ?? '') ? ` · ${build.date}` : '';
  return { text: `version ${build.commit.slice(0, 7)}${date}`, href: `${REPO_URL}/commit/${build.commit}` };
}

/** The commit a copy of this file (as the site serves it now) was deployed from, or null. */
export function deployedCommit(text) {
  const m = /^export const BUILD = \{ commit: '([0-9a-f]{7,40})'/m.exec(typeof text === 'string' ? text : '');
  return m ? m[1] : null;
}

/**
 * The commit of a newer version than the page runs, if the site serves one, else null. Only
 * between two deployed builds: a development page (BUILD null) is never told, nor is one
 * offline (the service worker gives back the copy it has, which is this one).
 */
export function newerBuild(text, build = BUILD) {
  const c = deployedCommit(text);
  return build?.commit && c && c !== build.commit ? c : null;
}

/** How often an open page asks whether there is a newer version, and at most how often. */
export const UPDATE_EVERY_MS = 30 * 60 * 1000;
export const UPDATE_GAP_MS = 5 * 60 * 1000;
