// "A new version is out": the badge at the top (when Settings > Check for new versions is on),
// what's new in it, and - in the Windows app - updating itself: asked first, your data backed up,
// the download checked against what GitHub published, then the app restarts and this page
// reconnects by itself. Run from the Python files, it links to the download page instead.

import { api } from './api.js';
import { confirmDialog } from './dialogs.js';
import { esc, toast } from './util.js';

const $ = (sel) => document.querySelector(sel);
let app;
let current = null;

export function initUpdate(appRef) {
  app = appRef;
  $('#update-badge').addEventListener('click', () => openUpdate());
  $('#update-actions').addEventListener('click', (event) => {
    const button = event.target.closest('[data-act]');
    if (button?.dataset.act === 'install') install();
    if (button?.dataset.act === 'later') $('#update-dialog').close();
  });
}

/** The badge: shown while a newer version is out. */
export function showUpdate(update) {
  current = update;
  const badge = $('#update-badge');
  const was = badge.hidden;
  badge.hidden = !update?.newer;
  if (update?.newer) {
    badge.textContent = `Version ${update.latest} is out`;
    if (was) badge.classList.add('arrived');
  }
}

/** Release notes as written on GitHub (a little Markdown: headings, lists, bold, code, links). */
function notesHtml(text) {
  const inline = (line) => esc(line)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  const out = [];
  let list = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      if (!list) { list = []; out.push(list); }
      list.push(inline(bullet[1]));
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) { list[list.length - 1] += ` ${inline(line.trim())}`; continue; }
    list = null;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) out.push(`<h4>${inline(heading[1])}</h4>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  return out.map((part) => (Array.isArray(part) ? `<ul>${part.map((li) => `<li>${li}</li>`).join('')}</ul>` : part)).join('');
}

export function openUpdate() {
  const u = current;
  if (!u?.newer) return;
  $('#update-title').textContent = `Version ${u.latest} is out`;
  const size = u.size ? ` (${Math.round(u.size / 1e6)} MB)` : '';
  $('#update-body').innerHTML = `<p class="update-lead">You have version ${esc(u.current)}. ${u.can_install
      ? `The app can update itself: it backs your data up, downloads the new version${esc(size)} from GitHub, checks it's exactly
        the file GitHub published, and restarts.`
      : u.frozen ? 'Download it from the release page and run it in place of this one.'
        : 'You run the app from its Python files: download the new version from the release page (or <code>git pull</code> in its folder), then restart it.'}</p>
    <div class="release-notes">${notesHtml(u.notes) || '<p class="muted">No notes for this version.</p>'}</div>`;
  $('#update-actions').innerHTML = `<a class="btn" href="${esc(u.url)}" target="_blank" rel="noopener noreferrer">Open the release page ↗</a>
    <span class="spacer"></span><button type="button" class="btn" data-act="later">Not now</button>
    ${u.can_install ? '<button type="button" class="btn btn-primary" data-act="install">Download and restart</button>' : ''}`;
  $('#update-dialog').showModal();
}

async function install() {
  const u = current;
  const size = u.size ? ` (${Math.round(u.size / 1e6)} MB)` : '';
  const answer = await confirmDialog({
    title: `Update to version ${u.latest}?`,
    message: `This downloads the new version${size} and restarts the app. Your data is backed up first and stays as it is. `
      + 'The app closes for a few seconds while the new version starts; this page reconnects by itself.',
    buttons: [{ label: 'Cancel', value: null }, { label: 'Download and restart', value: true, kind: 'primary' }],
  });
  if (!answer) return;
  $('#update-dialog').close();
  let job;
  try {
    ({ job } = await api('/update/install', { method: 'POST' }));
  } catch (error) {
    toast(error.message, 'error', 12000);
    return;
  }
  app.showJob(job);
  // Followed here rather than by the usual job watcher: the app closes as the job ends.
  let restarting = false;
  const follow = setInterval(async () => {
    let now;
    try {
      ({ job: now } = await api('/jobs/current'));
    } catch {
      if (restarting) { clearInterval(follow); awaitRestart(u.latest); }
      return;
    }
    if (now && now.id === job.id && now.status === 'running') {
      app.showJob(now);
      restarting = restarting || /Restarting/.test(now.message || '');
      return;
    }
    clearInterval(follow);
    if (now && now.id === job.id && now.status === 'error') {
      document.getElementById('job-banner').hidden = true;
      toast(now.error || 'The update stopped - nothing was changed.', 'error', 15000);
      return;
    }
    awaitRestart(u.latest);
  }, 1000);
}

/** The app is restarting as the new version: wait for it to answer, then reload the page. */
function awaitRestart(version) {
  document.getElementById('job-banner').hidden = true;
  $('#restart-title').textContent = `Restarting as version ${version}…`;
  $('#restart-overlay').hidden = false;
  const started = Date.now();
  const poll = setInterval(async () => {
    try {
      const status = await api('/status');
      if (status.version === version || Date.now() - started > 120000) {
        clearInterval(poll);
        window.location.reload();
      }
    } catch {
      if (Date.now() - started > 120000) {
        clearInterval(poll);
        $('#restart-text').textContent = 'The app hasn\'t come back yet. Open it again from its shortcut, then reload this page.';
      }
    }
  }, 1500);
}
