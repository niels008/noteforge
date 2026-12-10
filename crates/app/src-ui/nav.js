// Where the user is: the current page and the item open in the right-hand panel, plus back/forward.

export const nav = { route: { page: "today" }, item: null, history: [], pos: -1 };
const subs = new Set();
export const onNav = (fn) => subs.add(fn);
const emit = () => { for (const fn of subs) fn(); };

const snapshot = () => JSON.stringify({ route: nav.route, item: nav.item });

function push() {
  nav.history = nav.history.slice(0, nav.pos + 1);
  nav.history.push(snapshot());
  nav.pos = nav.history.length - 1;
}

export function go(route) {
  if (JSON.stringify(route) === JSON.stringify(nav.route) && !nav.item) return;
  nav.route = route;
  nav.item = null;
  push();
  emit();
}

// Open a task, event or note in the right-hand panel.
export function openItem(kind, id) {
  if (nav.item?.kind === kind && nav.item.id === id) return;
  nav.item = { kind, id };
  push();
  emit();
}

// The open item got a new id (a note's id is its file path, so renaming or moving it changes the id).
// The current history entry is updated in place rather than adding a new one.
export function renameItem(id) {
  if (!nav.item || nav.item.id === id) return;
  nav.item = { ...nav.item, id };
  nav.history[nav.pos] = snapshot();
}

export function closeItem() {
  if (!nav.item) return;
  nav.item = null;
  push();
  emit();
}

function restore(pos) {
  nav.pos = pos;
  ({ route: nav.route, item: nav.item } = JSON.parse(nav.history[pos]));
  emit();
}
export const canBack = () => nav.pos > 0;
export const canForward = () => nav.pos < nav.history.length - 1;
export const back = () => { if (canBack()) restore(nav.pos - 1); };
export const forward = () => { if (canForward()) restore(nav.pos + 1); };

push(); // the starting page is the first history entry
