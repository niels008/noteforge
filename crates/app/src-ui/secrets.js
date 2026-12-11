// The Secrets page. Values live in the system Keychain; this page only holds one in memory while it is
// shown or being edited, hides it again after a short time, when the window loses focus, or when you
// leave the page, and clears the clipboard after copying. It is not part of what assistants can reach.

import { pageHeader } from "./tasks.js";
import { icon } from "./icons.js";
import { ask, call, h, toast } from "./ui.js";

const KINDS = ["Password", "API key", "Token", "SSH key", "Certificate or key", "Environment variable", "Other"];
const REVEAL_MS = 15000;
const CLIPBOARD_MS = 30000;
const hiders = new Set(); // functions that hide whatever is currently revealed

const hideAll = () => { for (const f of [...hiders]) f(); };
window.addEventListener("blur", hideAll);
document.addEventListener("visibilitychange", () => { if (document.hidden) hideAll(); });

async function copySecret(value) {
  try { await navigator.clipboard.writeText(value); } catch { toast("Could not copy", true); return; }
  toast("Copied. The clipboard is cleared in 30 seconds.");
  setTimeout(async () => {
    try { if ((await navigator.clipboard.readText()) === value) await navigator.clipboard.writeText(""); } catch { /* no permission to read it back: leave the clipboard alone */ }
  }, CLIPBOARD_MS);
}

function when(ms) {
  return ms ? new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "";
}

export function secretsPage() {
  hideAll();
  const list = h("div", { class: "secret-list" });
  const formBox = h("div", {});
  const add = h("button", { class: "pill-btn solid", onclick: () => openForm(null) }, "+ New secret");

  async function paint() {
    let items;
    try { items = await call("secrets_list"); } catch { return; }
    list.replaceChildren(...(items.length ? items.map(row) : [h("div", { class: "empty" }, h("b", {}, "No secrets yet"), h("div", { class: "muted" }, "Press “New secret” to store a password, API key or token. It is encrypted before it is saved."))]));
  }

  function row(item) {
    const value = h("code", { class: "secret-value", hidden: true });
    let timer = null;
    const hide = () => { clearTimeout(timer); value.hidden = true; value.textContent = ""; reveal.textContent = "Show"; hiders.delete(hide); };
    const reveal = h("button", { class: "pill-btn", onclick: async () => {
      if (!value.hidden) { hide(); return; }
      try {
        const full = await call("secret_get", { id: item.id });
        hideAll();
        value.textContent = full.secret;
        value.hidden = false;
        reveal.textContent = "Hide";
        hiders.add(hide);
        timer = setTimeout(hide, REVEAL_MS);
      } catch { /* call() already showed the reason */ }
    } }, "Show");
    return h("div", { class: "setting-card secret-row" },
      h("div", { class: "ico" }, icon("lock-keyhole")),
      h("div", { class: "grow" }, h("b", {}, item.name), h("div", { class: "muted" }, `${item.kind} · changed ${when(item.updated_ms)}`), value),
      reveal,
      h("button", { class: "pill-btn", onclick: async () => { try { const f = await call("secret_get", { id: item.id }); await copySecret(f.secret); } catch { /* shown by call() */ } } }, "Copy"),
      h("button", { class: "pill-btn", onclick: () => openForm(item.id) }, "Edit"),
      h("button", { class: "pill-btn danger", onclick: async () => {
        if (!(await ask({ title: `Delete “${item.name}”?`, text: "It is removed for good and cannot be recovered.", ok: "Delete", danger: true }))) return;
        try { await call("secret_delete", { id: item.id }); toast("Secret deleted"); paint(); } catch { /* shown */ }
      } }, "Delete"));
  }

  async function openForm(id) {
    let f = { name: "", kind: "Password", username: "", secret: "", url: "", notes: "" };
    if (id) { try { f = await call("secret_get", { id }); } catch { return; } }
    const field = (label, el) => h("label", { class: "secret-field" }, h("span", { class: "muted" }, label), el);
    const name = h("input", { value: f.name, placeholder: "For example: Build server login", maxLength: 120, "aria-label": "Name" });
    const kind = h("select", { "aria-label": "Kind" }, KINDS.map((k) => h("option", { value: k, selected: k === f.kind }, k)));
    const user = h("input", { value: f.username, autocomplete: "off", "aria-label": "Username" });
    // A masked multi-line box, so long keys (SSH, certificates) fit as well as one-line passwords.
    const secret = h("textarea", { class: "secret-input masked", rows: 2, autocomplete: "off", spellcheck: false, "aria-label": "Secret" });
    secret.value = f.secret;
    const show = h("button", { type: "button", class: "pill-btn", onclick: () => { const on = secret.classList.toggle("masked"); show.textContent = on ? "Show" : "Hide"; } }, "Show");
    const url = h("input", { value: f.url, placeholder: "https://…", autocomplete: "off", "aria-label": "Web address" });
    const notes = h("textarea", { rows: 3, spellcheck: false, "aria-label": "Notes" }, f.notes);
    notes.value = f.notes;
    const close = () => { secret.value = ""; formBox.replaceChildren(); add.hidden = false; };
    const save = h("button", { class: "pill-btn solid", onclick: async () => {
      try {
        await call("secret_save", { input: { id, name: name.value, kind: kind.value, username: user.value, secret: secret.value, url: url.value, notes: notes.value } });
        toast("Saved, encrypted");
        close(); paint();
      } catch { /* shown */ }
    } }, "Save");
    formBox.replaceChildren(h("div", { class: "mcp-token secret-form" },
      h("b", {}, id ? "Edit secret" : "New secret"),
      field("Name (not secret: it is shown in the list)", name), field("Kind", kind), field("Username", user),
      field("Secret", h("div", { class: "vault-row secret-box" }, secret, show)), field("Web address", url), field("Notes (stored with the secret)", notes),
      h("div", { class: "vault-row" }, save, h("button", { class: "pill-btn", onclick: close }, "Cancel"))));
    add.hidden = true;
    name.focus();
  }

  paint();
  return [
    pageHeader("Secrets", "Encrypted on this computer, with the key held in your system's secure store (Keychain, Credential Manager or Secret Service). Not in your notes, and not visible to assistants connected through MCP.", add),
    formBox,
    list,
    h("div", { class: "muted mcp-foot" }, "A shown value hides itself after 15 seconds, when you switch away from the app, or when you leave this page. Copied values are cleared from the clipboard after 30 seconds. Don't paste secrets into notes: assistants can read notes."),
  ];
}

