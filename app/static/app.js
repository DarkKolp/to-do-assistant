"use strict";

const WEEKDAYS = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"]; // 0 = segunda, como no backend

const $ = (selector, root = document) => root.querySelector(selector);

// ---------- datas ----------
// Tudo em AAAA-MM-DD no fuso horário local. (toISOString() usa UTC: a planear à
// noite, podia dar o dia errado.) As datas são lidas às 12:00 para o horário de
// verão nunca as empurrar para o dia ao lado.
const toISO = (date) => date.toLocaleDateString("sv-SE");
const parse = (iso) => new Date(`${iso}T12:00:00`);
const today = () => toISO(new Date());
const addDays = (iso, days) => {
  const date = parse(iso);
  date.setDate(date.getDate() + days);
  return toISO(date);
};
const mondayOf = (iso) => addDays(iso, -((parse(iso).getDay() + 6) % 7));
const lastDayOf = (month) => {
  const [year, number] = month.split("-").map(Number);
  return toISO(new Date(year, number, 0, 12));
};
const format = (iso, options) => parse(iso).toLocaleDateString("pt-PT", options);

// ---------- estado ----------
const state = {
  space: null, // id do espaço aberto (Pessoal ou Casa)
  day: today(), // dia selecionado
  month: today().slice(0, 7), // mês mostrado no calendário (AAAA-MM)
  tasks: [], // tarefas do intervalo visível (semana + mês do calendário)
  tags: [],
};

const byDay = (day) => state.tasks.filter((task) => task.day === day);
const weekDays = () => Array.from({ length: 7 }, (_, i) => addDays(mondayOf(state.day), i));

function ratio(tasks) {
  const done = tasks.filter((task) => task.done).length;
  return { done, total: tasks.length, pct: tasks.length ? (done / tasks.length) * 100 : 0 };
}

// ---------- pequenos utilitários ----------
// h("button", {class: "x", onclick: fn}, "texto", outroElemento) cria um elemento.
// Os textos entram sempre como texto (nunca como HTML), por isso um título com
// "<b>" aparece tal e qual e não pode injetar nada.
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (key === "class") el.className = value;
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.flat().filter((child) => child != null && child !== false));
  return el;
}

function toast(message) {
  const el = h("div", { class: "toast", role: "status" }, message);
  $("#toasts").append(el);
  setTimeout(() => el.remove(), 4500);
}

async function api(path, options = {}) {
  const init = { method: options.method, headers: { Authorization: `Bearer ${await accessToken()}` } };
  if (options.body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }
  const response = await fetch(path, init);
  if (!response.ok) {
    let message = `Erro ${response.status}`;
    try {
      const data = await response.json();
      if (typeof data.detail === "string") message = data.detail;
    } catch {
      /* resposta sem JSON */
    }
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
}

// ---------- carregar dados ----------
function visibleRange() {
  const weekStart = mondayOf(state.day);
  const weekEnd = addDays(weekStart, 6);
  const gridStart = mondayOf(`${state.month}-01`);
  const gridEnd = addDays(mondayOf(lastDayOf(state.month)), 6);
  // As datas AAAA-MM-DD ordenam-se bem como texto.
  return [weekStart < gridStart ? weekStart : gridStart, weekEnd > gridEnd ? weekEnd : gridEnd];
}

let loadTicket = 0;
async function load() {
  const ticket = ++loadTicket; // se o utilizador navegar depressa, só vale a última resposta
  const [start, end] = visibleRange();
  try {
    const tasks = await api(`/tasks?space_id=${state.space}&start=${start}&end=${end}`);
    if (ticket !== loadTicket) return;
    state.tasks = tasks;
  } catch {
    toast("Não consegui carregar as tarefas. Tenta outra vez.");
  }
  render();
}

async function loadTags() {
  const space = state.space;
  try {
    const tags = await api(`/tags?space_id=${space}`);
    if (space === state.space) state.tags = tags;
  } catch {
    toast("Não consegui carregar as tags.");
  }
}

// Corre uma ação na API, mostra o erro se falhar e volta a carregar os dados.
async function run(action, errorMessage = "Não consegui guardar a alteração.") {
  try {
    await action();
  } catch (error) {
    toast(error.message || errorMessage);
  }
  await load();
}

// ---------- desenhar ----------
function render() {
  renderHero();
  renderWeek();
  renderLists();
  renderCalendar();
}

function progressRow(label, stats) {
  const pct = Math.round(stats.pct);
  const summary = stats.total ? `${stats.done} de ${stats.total}` : "sem itens";
  return h(
    "div",
    {},
    h("div", { class: "prog-head" }, h("span", {}, label), h("span", { class: "mut" }, stats.total ? `${stats.done}/${stats.total}` : "—")),
    h(
      "div",
      {
        class: "bar",
        role: "progressbar",
        "aria-valuenow": pct,
        "aria-valuemin": 0,
        "aria-valuemax": 100,
        "aria-label": `${label}: ${summary}`,
      },
      h("i", { style: `width:${pct}%` }),
    ),
  );
}

function renderHero() {
  const hour = new Date().getHours();
  $("#greeting").textContent = hour < 6 ? "boa noite" : hour < 12 ? "bom dia" : hour < 20 ? "boa tarde" : "boa noite";
  $("#day-title").textContent = format(state.day, { weekday: "long" });
  const relative = state.day === today() ? " · hoje" : state.day === addDays(today(), 1) ? " · amanhã" : "";
  $("#day-sub").textContent = format(state.day, { day: "numeric", month: "long", year: "numeric" }) + relative;

  const dayTasks = byDay(state.day);
  const weekTasks = weekDays().flatMap(byDay);
  $("#bars").replaceChildren(
    progressRow("Tarefas do dia", ratio(dayTasks)),
    progressRow("Semana", ratio(weekTasks)),
  );
}

function renderWeek() {
  const days = weekDays();
  $("#week").replaceChildren(
    h("button", { type: "button", class: "icon", "aria-label": "Semana anterior", onclick: () => selectDay(addDays(state.day, -7)) }, "‹"),
    ...days.map((day, index) => {
      const stats = ratio(byDay(day));
      const label = format(day, { weekday: "long", day: "numeric", month: "long" });
      return h(
        "button",
        {
          type: "button",
          class: `day ${day === today() ? "is-today" : ""}`,
          "aria-pressed": String(day === state.day),
          "aria-label": `${label}: ${stats.total ? `${stats.done} de ${stats.total} concluídas` : "sem itens"}`,
          onclick: () => selectDay(day),
        },
        h("small", {}, WEEKDAYS[index]),
        h("b", {}, String(parse(day).getDate())),
        h("span", { class: "mini" }, h("i", { style: `width:${stats.pct}%` })),
      );
    }),
    h("button", { type: "button", class: "icon", "aria-label": "Semana seguinte", onclick: () => selectDay(addDays(state.day, 7)) }, "›"),
  );
}

function taskItem(task) {
  const showMeta = task.tags.length > 0 || task.series_id;
  return h(
    "li",
    { class: `item ${task.done ? "done" : ""}`, dataset: { id: task.id } },
    h(
      "button",
      {
        type: "button",
        class: "ck",
        dataset: { action: "toggle" },
        "aria-pressed": String(task.done),
        "aria-label": `${task.done ? "Reabrir" : "Concluir"}: ${task.title}`,
      },
      h("span", {}, task.done ? "✓" : ""),
    ),
    h(
      "button",
      { type: "button", class: "main", dataset: { action: "edit" }, "aria-label": `Editar: ${task.title}` },
      h("b", {}, task.title),
      showMeta
        ? h("span", { class: "meta" }, ...task.tags.map((tag) => h("span", { class: "tag" }, tag.name)), task.series_id ? h("span", { class: "mut" }, "↻ repete") : null)
        : null,
    ),
    !task.done
      ? h("button", { type: "button", class: "move", dataset: { action: "tomorrow" }, "aria-label": `Passar para o dia seguinte: ${task.title}` }, "amanhã →")
      : null,
  );
}

function fillList(list, tasks, emptyText) {
  // Por fazer primeiro, concluídas no fim; dentro de cada grupo, pela ordem de criação.
  const sorted = [...tasks].sort((a, b) => a.done - b.done || a.id - b.id);
  list.replaceChildren(...(sorted.length ? sorted.map(taskItem) : [h("li", { class: "empty" }, emptyText)]));
}

function renderLists() {
  const tasks = byDay(state.day);
  fillList($("#tasks-list"), tasks, "Sem tarefas neste dia. Escreve a primeira acima.");
  const stats = ratio(tasks);
  $("#tasks-count").textContent = stats.total ? `${stats.done}/${stats.total}` : "0";
}

function renderCalendar() {
  const first = `${state.month}-01`;
  const end = addDays(mondayOf(lastDayOf(state.month)), 6);
  const days = [];
  for (let day = mondayOf(first); day <= end; day = addDays(day, 1)) days.push(day);

  $("#cal-title").textContent = format(first, { month: "long", year: "numeric" });
  $("#cal-grid").replaceChildren(
    ...WEEKDAYS.map((name) => h("small", { class: "cal-head" }, name)),
    ...days.map((day) => {
      const items = byDay(day).sort((a, b) => a.id - b.id);
      const classes = ["cell", "btn"];
      if (day.slice(0, 7) !== state.month) classes.push("out");
      if (day === today()) classes.push("is-today");
      return h(
        "button",
        {
          type: "button",
          class: classes.join(" "),
          "aria-pressed": String(day === state.day),
          "aria-label": `${format(day, { day: "numeric", month: "long" })}: ${items.length} ${items.length === 1 ? "item" : "itens"}`,
          onclick: () => selectDay(day),
        },
        h("span", { class: "num" }, String(parse(day).getDate())),
        h(
          "span",
          { class: "dots" },
          ...items.slice(0, 8).map((task) => h("i", { class: `dot ${task.done ? "done" : ""}` })),
          items.length > 8 ? h("small", {}, `+${items.length - 8}`) : null,
        ),
      );
    }),
  );
}

// ---------- navegação ----------
function selectDay(day) {
  state.day = day;
  state.month = day.slice(0, 7);
  render(); // mostra já o dia novo; o load() a seguir traz o que faltar
  load();
}

function shiftMonth(delta) {
  const date = parse(`${state.month}-01`);
  date.setMonth(date.getMonth() + delta);
  state.month = toISO(date).slice(0, 7);
  load();
}

// ---------- ações na lista ----------
async function toggleDone(task) {
  task.done = !task.done; // otimista: muda já no ecrã e confirma com a API
  render();
  try {
    await api(`/tasks/${task.id}`, { method: "PATCH", body: { done: task.done } });
  } catch {
    task.done = !task.done;
    toast("Não consegui atualizar a tarefa.");
  }
  render();
}

function onListClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const id = Number(button.closest("li").dataset.id);
  const task = state.tasks.find((item) => item.id === id);
  if (!task) return;
  if (button.dataset.action === "toggle") toggleDone(task);
  else if (button.dataset.action === "edit") openTaskDialog(task);
  else if (button.dataset.action === "tomorrow") run(() => api(`/tasks/${id}/move-to-tomorrow`, { method: "POST" }));
}

$("#tasks-list").addEventListener("click", onListClick);

$("#add-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#title");
  const title = input.value.trim();
  if (!title) return;
  const submit = $("button[type=submit]", event.target);
  submit.disabled = true; // evita criar a mesma tarefa duas vezes ao tocar em dobro
  await run(() => api("/tasks", { method: "POST", body: { space_id: state.space, title, day: state.day } }));
  input.value = "";
  submit.disabled = false;
  input.focus(); // pronto para escrever a seguinte
});

// ---------- diálogos ----------
function dialogShell(title) {
  const body = h("div", { class: "dlg-body" });
  const dialog = h("dialog", { "aria-label": title });
  dialog.append(
    h("div", { class: "dlg-head" }, h("h2", {}, title), h("button", { type: "button", class: "icon", "aria-label": "Fechar", onclick: () => dialog.close() }, "✕")),
    body,
  );
  // Clicar fora do cartão (no fundo escurecido) fecha. O cartão tem sempre o corpo por cima.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  return { dialog, body };
}

function ask(title, text, choices) {
  return new Promise((resolve) => {
    const { dialog, body } = dialogShell(title);
    let answer = null;
    body.append(
      h("p", {}, text),
      h(
        "div",
        { class: "row end" },
        ...choices.map(([value, label, cls]) =>
          h("button", { type: "button", class: `btn ${cls || ""}`, onclick: () => { answer = value; dialog.close(); } }, label),
        ),
      ),
    );
    dialog.addEventListener("close", () => resolve(answer));
    dialog.showModal();
  });
}

function openTaskDialog(task = null) {
  const editing = task !== null;
  const { dialog, body } = dialogShell(editing ? "Editar" : "Nova");
  const chosen = new Set(editing ? task.tags.map((tag) => tag.id) : []);

  // tags
  const tagBox = h("div", { class: "chips" });
  const drawTags = () => {
    tagBox.replaceChildren(
      ...(state.tags.length ? state.tags.map((tag) =>
        h(
          "label",
          { class: "chip" },
          h("input", { type: "checkbox", checked: chosen.has(tag.id), onchange: (e) => (e.target.checked ? chosen.add(tag.id) : chosen.delete(tag.id)) }),
          tag.name,
        ),
      ) : [h("span", { class: "hint" }, "Ainda não tens tags. Cria a primeira abaixo.")]),
    );
  };
  const newTag = h("input", { type: "text", placeholder: "Nova tag (ex.: estudo)", maxLength: 40, "aria-label": "Nome da nova tag" });
  const addTag = async () => {
    const name = newTag.value.trim();
    if (!name) return;
    try {
      const tag = await api("/tags", { method: "POST", body: { space_id: state.space, name } });
      await loadTags();
      chosen.add(tag.id);
      newTag.value = "";
      drawTags();
    } catch (error) {
      errorBox.textContent = error.message;
    }
  };
  newTag.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault(); // Enter aqui cria a tag, não envia o formulário
      addTag();
    }
  });

  // repetir (só ao criar)
  const repeatSelect = h(
    "select",
    { name: "repeat", "aria-label": "Repetir" },
    ...[["none", "Não repetir"], ["daily", "Todos os dias"], ["weekdays", "Dias úteis (seg a sex)"], ["custom", "Dias específicos…"]].map(([value, label]) => h("option", { value }, label)),
  );
  const weekdayChips = h(
    "div",
    { class: "chips", hidden: true },
    ...WEEKDAYS.map((name, index) => h("label", { class: "chip" }, h("input", { type: "checkbox", name: "wd", value: String(index) }), name)),
  );
  const weeksSelect = h(
    "select",
    { name: "weeks", "aria-label": "Durante quanto tempo" },
    ...[[1, "1 semana"], [2, "2 semanas"], [4, "4 semanas"], [8, "8 semanas"], [12, "12 semanas"], [26, "26 semanas"]].map(([value, label]) =>
      h("option", { value, selected: value === 4 }, label),
    ),
  );
  const durationBox = h("label", { class: "field", hidden: true }, "Durante", weeksSelect);
  const repeatHint = h("p", { class: "hint", hidden: true }, "Cria uma tarefa por dia, a partir do dia escolhido. Depois podes editar ou eliminar cada uma, ou “este e os seguintes”.");
  repeatSelect.addEventListener("change", () => {
    weekdayChips.hidden = repeatSelect.value !== "custom";
    durationBox.hidden = repeatSelect.value === "none";
    repeatHint.hidden = repeatSelect.value === "none";
  });

  // aplicar a série (só ao editar uma tarefa que repete)
  const scopeBox = h(
    "div",
    { class: "field", hidden: !(editing && task.series_id) },
    "Aplicar o título e as tags a",
    h(
      "div",
      { class: "chips" },
      h("label", { class: "chip" }, h("input", { type: "radio", name: "scope", value: "one", checked: true }), "só este dia"),
      h("label", { class: "chip" }, h("input", { type: "radio", name: "scope", value: "following" }), "este e os seguintes"),
    ),
  );

  const errorBox = h("p", { class: "error", role: "alert" });
  const submit = h("button", { type: "submit", class: "btn pri" }, "Guardar");
  const remove = editing ? h("button", { type: "button", class: "btn danger", onclick: () => removeTask(task, dialog) }, "Eliminar") : h("span");

  const form = h(
    "form",
    { class: "dlg-body", style: "padding:0" },
    h("label", { class: "field" }, "Título", h("input", { name: "title", type: "text", value: editing ? task.title : "", required: true, maxLength: 200, autofocus: true })),
    h("label", { class: "field" }, "Dia", h("input", { name: "day", type: "date", value: editing ? task.day : state.day, required: true })),
    h("div", { class: "field" }, "Tags", tagBox, h("div", { class: "row nw" }, newTag, h("button", { type: "button", class: "btn", onclick: addTag }, "Criar tag"))),
    editing
      ? scopeBox
      : h("div", { class: "field" }, h("label", { class: "field" }, "Repetir", repeatSelect), weekdayChips, durationBox, repeatHint),
    errorBox,
    h("div", { class: "row", style: "justify-content:space-between" }, remove, submit),
  );
  body.append(form);
  drawTags();

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const title = String(data.get("title")).trim();
    const day = String(data.get("day"));
    if (!title || !day) return;

    const tagIds = [...chosen];

    submit.disabled = true;
    errorBox.textContent = "";
    try {
      if (editing) {
        const scope = data.get("scope") === "following" ? "following" : "one";
        await api(`/tasks/${task.id}?scope=${scope}`, { method: "PATCH", body: { title, day, tag_ids: tagIds } });
      } else {
        const repeat = data.get("repeat");
        if (repeat === "none") {
          await api("/tasks", { method: "POST", body: { space_id: state.space, title, day, tag_ids: tagIds } });
        } else {
          const weekdays = repeat === "daily" ? [0, 1, 2, 3, 4, 5, 6] : repeat === "weekdays" ? [0, 1, 2, 3, 4] : data.getAll("wd").map(Number);
          if (!weekdays.length) throw new Error("Escolhe pelo menos um dia da semana.");
          const until = addDays(day, Number(data.get("weeks")) * 7 - 1);
          await api("/tasks/repeat", { method: "POST", body: { space_id: state.space, title, day, tag_ids: tagIds, weekdays, until } });
        }
        state.day = day; // salta para o dia da nova tarefa, para a veres logo
        state.month = day.slice(0, 7);
      }
      dialog.close();
      await load();
    } catch (error) {
      errorBox.textContent = error.message;
      submit.disabled = false;
    }
  });

  dialog.showModal();
}

async function removeTask(task, editDialog) {
  const choice = task.series_id
    ? await ask("Eliminar", `“${task.title}” faz parte de uma repetição. O que queres eliminar?`, [
        ["one", "Só este dia"],
        ["following", "Este e os seguintes", "danger"],
        ["cancel", "Cancelar"],
      ])
    : await ask("Eliminar", `Eliminar “${task.title}”? Não dá para desfazer.`, [
        ["one", "Eliminar", "danger"],
        ["cancel", "Cancelar"],
      ]);
  if (!choice || choice === "cancel") return;
  editDialog.close();
  await run(() => api(`/tasks/${task.id}?scope=${choice}`, { method: "DELETE" }), "Não consegui eliminar a tarefa.");
}

// ---------- perfil e partilha ----------
// Mete os espaços no seletor e abre `preferred` (ou o primeiro, se já não o vir).
async function refreshSpaces(preferred) {
  const spaces = await api("/spaces");
  $("#space").replaceChildren(...spaces.map((space) => h("option", { value: space.id }, space.name)));
  const id = (spaces.find((space) => space.id === preferred) || spaces[0]).id;
  $("#space").value = id;
  if (id !== state.space) await openSpace(id);
  return spaces;
}

async function openProfile() {
  const { dialog, body } = dialogShell("Perfil");
  const errorBox = h("p", { class: "error", role: "alert" });
  const list = h("div", { class: "dlg-body", style: "padding:0" });
  const me = await currentUser();

  // Corre uma alteração, mostra o erro aqui dentro e volta a desenhar.
  const change = async (action) => {
    errorBox.textContent = "";
    try {
      await action();
      await draw();
    } catch (error) {
      errorBox.textContent = error.message;
    }
  };

  const textForm = (label, placeholder, type, button, onSubmit) => {
    const input = h("input", { type, placeholder, required: true, "aria-label": label });
    return h(
      "form",
      { class: "row nw", onsubmit: (event) => { event.preventDefault(); change(() => onSubmit(input.value)); } },
      input,
      h("button", { type: "submit", class: "btn" }, button),
    );
  };

  async function spaceBlock(space) {
    const members = await api(`/spaces/${space.id}/members`);
    const remove = (member) => async () => {
      const mine = member.id === me.id;
      const answer = await ask(
        mine ? "Sair do espaço" : "Remover pessoa",
        mine ? `Deixas de ver as tarefas de “${space.name}”.` : `${member.email} deixa de ver “${space.name}”.`,
        [["yes", mine ? "Sair" : "Remover", "danger"], ["no", "Cancelar"]],
      );
      if (answer !== "yes") return;
      await change(async () => {
        await api(`/spaces/${space.id}/members/${member.id}`, { method: "DELETE" });
        await refreshSpaces(state.space);
      });
    };
    return h(
      "div",
      { class: "field" },
      h("b", {}, space.name),
      h(
        "ul",
        { class: "members" },
        ...members.map((member) =>
          h(
            "li",
            {},
            h("span", {}, member.id === me.id ? `${member.email} (tu)` : member.email),
            members.length > 1 ? h("button", { type: "button", class: "btn", onclick: remove(member) }, member.id === me.id ? "sair" : "remover") : null,
          ),
        ),
      ),
      textForm(`Email a juntar a ${space.name}`, "email da pessoa", "email", "Juntar", (email) =>
        api(`/spaces/${space.id}/members`, { method: "POST", body: { email } }),
      ),
    );
  }

  async function draw() {
    const spaces = await api("/spaces");
    const shared = spaces.filter((space) => space.kind === "shared");
    const blocks = await Promise.all(shared.map(spaceBlock));
    list.replaceChildren(
      ...blocks,
      h(
        "div",
        { class: "field" },
        "Novo espaço partilhado",
        textForm("Nome do novo espaço", "ex.: Casa", "text", "Criar", async (name) => {
          const space = await api("/spaces", { method: "POST", body: { name } });
          await refreshSpaces(space.id);
        }),
      ),
    );
  }

  body.append(
    h("p", { class: "mut" }, me.email),
    list,
    errorBox,
    h("button", { type: "button", class: "btn", onclick: signOut }, "Terminar sessão"),
  );
  dialog.showModal();
  await change(async () => {});
}

// ---------- arranque ----------
$("#new-btn").addEventListener("click", () => openTaskDialog());
$("#fab").addEventListener("click", () => openTaskDialog());
$("#cal-prev").addEventListener("click", () => shiftMonth(-1));
$("#cal-next").addEventListener("click", () => shiftMonth(1));
$("#cal-today").addEventListener("click", () => selectDay(today()));

$("#profile").addEventListener("click", openProfile);
$("#space").addEventListener("change", (event) => openSpace(Number(event.target.value)));

async function openSpace(id) {
  state.space = id;
  state.tasks = []; // nunca mostrar as tarefas do espaço anterior
  state.tags = [];
  localStorage.setItem("space", id); // só para reabrir no mesmo sítio
  render();
  await loadTags();
  await load();
}

render();
startAuth(async () => {
  try {
    // O primeiro pedido vem sozinho: é ele que cria a pessoa na base de dados.
    const saved = Number(localStorage.getItem("space"));
    await refreshSpaces(saved);
  } catch (error) {
    toast(error.message);
    document.body.classList.remove("signed-out"); // para o "perfil" (terminar sessão) ficar à vista
  }
});
