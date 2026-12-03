const paths = {
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
  chart: '<path d="M3 3v18h18M8 16v-4m5 4V8m5 8V5"/>',
  tag: '<path d="M20 13 13 20a2 2 0 0 1-2.8 0L3 12.8V4h8.8l8.2 8a1 1 0 0 1 0 1Z"/><circle cx="7.5" cy="8" r="1"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  filter: '<path d="M4 5h16l-6 7v6l-4 2v-8z"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  target: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  sliders: '<path d="M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  box: '<path d="M12 3 3.5 7.5v9L12 21l8.5-4.5v-9L12 3ZM3.5 7.5 12 12l8.5-4.5M12 12v9M7.75 5.25l8.5 4.5"/>',
  select: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 2.5 2.5L16 9"/>',
  eye: '<path d="M2 12s3.4-6 10-6 10 6 10 6-3.4 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2"/>',
  "eye-off": '<path d="m3 3 18 18M9.4 6.4A11 11 0 0 1 12 6c6.6 0 10 6 10 6a13 13 0 0 1-2.9 3.4M6.6 7.6A15 15 0 0 0 2 12s3.4 6 10 6a11 11 0 0 0 3.4-.5"/>',
  pause: '<path d="M9 5H6v14h3zM18 5h-3v14h3z"/>',
  fold: '<path d="m8 5 4 4 4-4m-8 14 4-4 4 4M5 12h14"/>',
  unfold: '<path d="m8 8 4-4 4 4m-8 8 4 4 4-4M5 12h14"/>',
  refresh: '<path d="M20 9a8 8 0 1 0 .2 5M20 4v5h-5"/>',
  undo: '<path d="m8 6-5 5 5 5m-5-5h12a5 5 0 0 1 5 5v2"/>',
};

export function icon(name) {
  return '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + paths[name] + '</svg>';
}

export function setCommandText(button, text) {
  const label = button.querySelector(".button-label-text") || button;
  label.textContent = text;
}

export function initPanelChrome() {
  for (const slot of document.querySelectorAll("[data-icon]")) slot.innerHTML = icon(slot.dataset.icon);
  for (const menu of document.querySelectorAll(".command-menu")) {
    const summary = menu.querySelector("summary");
    menu.addEventListener("click", (event) => {
      if (event.target.closest("button")) {
        menu.open = false;
        summary.focus();
      }
    });
    document.addEventListener("pointerdown", (event) => {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    });
    menu.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && menu.open) {
        event.stopPropagation();
        menu.open = false;
        summary.focus();
      }
    });
  }
}
