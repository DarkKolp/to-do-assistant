"use strict";

const WEEKDAYS = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"]; // 0 = segunda, como no backend
// O que pode vir depois do # no endereço, e que módulos tem cada tipo de espaço.
const VIEWS = ["inicio", "tarefas", "rotinas", "calendario", "compras", "ementa"];
const MODULES = {
  personal: ["inicio", "tarefas", "rotinas", "calendario"],
  shared: ["inicio", "tarefas", "compras", "ementa"],
};
const MEALS = [["lunch", "Almoço"], ["dinner", "Jantar"]];

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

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
const weekOf = (day) => Array.from({ length: 7 }, (_, i) => addDays(mondayOf(day), i));
// "Segunda, 14" (sem o "-feira", como no mockup)
const dayName = (iso) => {
  const name = format(iso, { weekday: "long" }).replace("-feira", "");
  return `${name[0].toUpperCase()}${name.slice(1)}, ${parse(iso).getDate()}`;
};
// "7 a 13 de dezembro", ou "28 de dezembro a 3 de janeiro"
const rangeLabel = (start, end) =>
  start.slice(0, 7) === end.slice(0, 7)
    ? `${parse(start).getDate()} a ${format(end, { day: "numeric", month: "long" })}`
    : `${format(start, { day: "numeric", month: "long" })} a ${format(end, { day: "numeric", month: "long" })}`;

// ---------- estado ----------
const state = {
  spaces: [], // os espaços da pessoa: [{id, name, kind}]
  space: null, // id do espaço aberto
  view: "inicio",
  day: today(), // dia selecionado (Tarefas e Calendário)
  month: today().slice(0, 7), // mês mostrado no calendário (AAAA-MM)
  calMode: "month", // "month" ou "week"
  tasks: [], // tarefas de TODOS os espaços, no intervalo que a vista atual precisa
  loaded: "", // que intervalo está em state.tasks (para não mostrar "sem tarefas" a meio)
  members: null, // quantas pessoas tem o espaço partilhado aberto
  routines: [], // rotinas e hábitos do espaço aberto, com o progresso de hoje
  shopping: [], // lista de compras do espaço aberto
  missing: [], // nomes da lista que fazem falta à ementa desta semana (o alerta)
  meals: [], // ementa da semana mostrada
  recipes: [],
  menuWeek: mondayOf(today()), // segunda-feira da semana mostrada na Ementa
  menuTab: "semana", // "semana" ou "receitas"
  recipeQuery: "",
  // Que dados estão carregados ("espaço:dia"), para mostrar "A carregar…" em vez de vazio.
  ready: { routines: "", shopping: "", menu: "" },
  openRoutines: new Set(), // ids das rotinas abertas no Início (ficam abertas ao marcar um passo)
};

const currentSpace = () => state.spaces.find((space) => space.id === state.space);
const isShared = () => currentSpace()?.kind === "shared";
const spaceOf = (task) => state.spaces.find((space) => space.id === task.space_id);

// As tarefas das rotinas aparecem no ecrã Rotinas, não nas listas de tarefas.
const plainTasks = () => state.tasks.filter((task) => task.routine_id == null);
// Só as tarefas do espaço aberto.
const ownTasks = () => plainTasks().filter((task) => task.space_id === state.space);
// No Pessoal, "hoje" e o calendário juntam também as dos espaços partilhados.
const mergedTasks = () => (isShared() ? ownTasks() : plainTasks());
const onDay = (tasks, day) => tasks.filter((task) => task.day === day);
const habits = () => state.routines.filter((routine) => routine.target != null);
const stepRoutines = () => state.routines.filter((routine) => routine.target == null);
const isReady = (what, day = today()) => state.ready[what] === `${state.space}:${day}`;

// Procura uma tarefa no que está carregado: nas listas ou nos passos das rotinas.
function findTask(id) {
  return state.tasks.find((task) => task.id === id) || state.routines.flatMap((routine) => routine.tasks).find((task) => task.id === id);
}

function ratio(tasks) {
  const done = tasks.filter((task) => task.done).length;
  return { done, total: tasks.length, pct: tasks.length ? Math.round((done / tasks.length) * 100) : 0 };
}

// Por fazer primeiro, concluídas no fim; dentro de cada grupo, as que têm hora
// primeiro (por hora) e depois pela ordem de criação.
const timeKey = (task) => task.time || "99";
const sortTasks = (tasks) => [...tasks].sort((a, b) => a.done - b.done || timeKey(a).localeCompare(timeKey(b)) || a.id - b.id);
const hhmm = (time) => (time ? time.slice(0, 5) : ""); // "08:00:00" → "08:00"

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

// Os ícones são SVG fixos, escritos aqui (nunca texto vindo de pessoas), por isso
// podem entrar como HTML.
const ICONS = {
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.3-5.5 6.5-5.5s5.7 2 6.5 5.5"/><circle cx="17" cy="9" r="2.8"/><path d="M17.5 14.5c2.3.3 3.7 2 4.2 4.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  prev: '<path d="M15 6l-6 6 6 6"/>',
  next: '<path d="M9 6l6 6-6 6"/>',
  fork: '<path d="M7 3v8a2 2 0 0 0 2 2v8M11 3v8M7 7h4M17 3c-2 2-2 6 0 8v10"/>',
};
function icon(name) {
  const box = document.createElement("template");
  box.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  return box.content.firstChild;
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
// Cada vista pede só o que mostra (a API recusa intervalos com mais de 400 dias).
function visibleRange() {
  if (state.view === "inicio") {
    // esta semana e a anterior (para comparar as duas no gráfico)
    const monday = mondayOf(today());
    return [addDays(monday, -7), addDays(monday, 6)];
  }
  if (state.view === "tarefas" || state.calMode === "week") {
    return [mondayOf(state.day), addDays(mondayOf(state.day), 6)];
  }
  return [mondayOf(`${state.month}-01`), addDays(mondayOf(lastDayOf(state.month)), 6)];
}

// Cada função "carregar" vai buscar dados e devolve outra função que os guarda no
// estado. Assim, se entretanto chegou um pedido mais recente, a resposta velha
// é simplesmente deitada fora (não chega a ser guardada).
async function loadTasks() {
  const range = visibleRange();
  const [start, end] = range;
  const lists = await Promise.all(state.spaces.map((space) => api(`/tasks?space_id=${space.id}&start=${start}&end=${end}`)));
  return () => {
    state.tasks = lists.flat();
    state.loaded = range.join();
  };
}

async function loadRoutines(space, day) {
  const routines = await api(`/routines?space_id=${space}&day=${day}`);
  return () => {
    state.routines = routines;
    state.ready.routines = `${space}:${day}`;
  };
}

async function loadShopping(space) {
  const monday = mondayOf(today());
  const [items, missing] = await Promise.all([
    api(`/shopping?space_id=${space}`),
    api(`/meal-plan/missing?space_id=${space}&start=${monday}&end=${addDays(monday, 6)}`),
  ]);
  return () => {
    state.shopping = items;
    state.missing = missing;
    state.ready.shopping = `${space}:${today()}`;
  };
}

async function loadMenu(space, monday, withRecipes) {
  const [meals, recipes] = await Promise.all([
    api(`/meal-plan?space_id=${space}&start=${monday}&end=${addDays(monday, 6)}`),
    withRecipes ? api(`/recipes?space_id=${space}`) : null,
  ]);
  return () => {
    state.meals = meals;
    if (recipes) state.recipes = recipes;
    state.ready.menu = `${space}:${monday}`;
  };
}

let loadTicket = 0;
async function load() {
  if (!state.spaces.length) return;
  const ticket = ++loadTicket; // se o utilizador navegar depressa, só vale a última resposta
  const { view, space } = state;
  const shared = isShared();
  const jobs = [];
  if (["inicio", "tarefas", "calendario"].includes(view)) jobs.push(loadTasks());
  if (view === "rotinas" || (view === "inicio" && !shared)) jobs.push(loadRoutines(space, today()));
  if (view === "compras" || (view === "inicio" && shared)) jobs.push(loadShopping(space));
  if (view === "ementa") jobs.push(loadMenu(space, state.menuWeek, true));
  if (view === "inicio" && shared) jobs.push(loadMenu(space, mondayOf(today()), false));
  try {
    const apply = await Promise.all(jobs);
    if (ticket !== loadTicket) return;
    apply.forEach((save) => save());
  } catch {
    toast("Não consegui carregar os dados. Tenta outra vez.");
  }
  render();
}

// Corre uma ação na API, mostra o erro se falhar e volta a carregar os dados.
// Devolve true se correu bem.
async function run(action, errorMessage = "Não consegui guardar a alteração.") {
  let ok = true;
  try {
    await action();
  } catch (error) {
    ok = false;
    toast(error.message || errorMessage);
  }
  await load();
  return ok;
}

// ---------- desenhar ----------
function render() {
  const kind = isShared() ? "shared" : "personal";
  // Cada tipo de espaço tem os seus módulos (o Calendário só no Pessoal, as Compras só na Casa…).
  if (!MODULES[kind].includes(state.view)) {
    state.view = "inicio";
    history.replaceState(null, "", "#inicio");
  }
  document.body.dataset.kind = kind;

  renderSpaces();
  for (const link of $$("#modules a")) {
    link.hidden = !MODULES[kind].includes(link.dataset.view);
    if (link.dataset.view === state.view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  for (const view of VIEWS) $(`#view-${view}`).hidden = view !== state.view;

  const draw = { inicio: renderHome, tarefas: renderTasks, rotinas: renderRoutines, calendario: renderCalendar, compras: renderShopping, ementa: renderMenu };
  draw[state.view]();
}

function renderSpaces() {
  $("#spaces").replaceChildren(
    ...state.spaces.map((space) =>
      h(
        "button",
        { type: "button", "aria-pressed": String(space.id === state.space), onclick: () => openSpace(space.id) },
        space.kind === "shared" ? icon("people") : null,
        space.name,
      ),
    ),
  );
}

// Uma linha de tarefa. `badge` mostra de que espaço partilhado vem (no Início e no Calendário).
function taskItem(task, { badge = false } = {}) {
  const space = spaceOf(task);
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
      h("span"),
    ),
    h(
      "button",
      { type: "button", class: "main", dataset: { action: "edit" }, "aria-label": `Editar: ${task.title}` },
      h("span", { class: "title" }, task.title),
      task.time ? h("span", { class: "time" }, hhmm(task.time)) : null,
      task.series_id && !task.routine_id ? h("span", { class: "tag" }, "repete") : null,
      ...task.tags.map((tag) => h("span", { class: "tag" }, tag.name)),
      badge && space?.kind === "shared" ? h("span", { class: "badge" }, icon("people"), space.name) : null,
    ),
  );
}

function fillList(list, tasks, emptyText, options) {
  if (tasks.length) list.replaceChildren(...tasks.map((task) => taskItem(task, options)));
  else list.replaceChildren(...(emptyText ? [h("li", { class: "empty" }, emptyText)] : []));
}

// ---------- Início ----------

// Uma rotina resumida ("Rotina Manhã · 0 de 2"). Ao tocar, abre e mostra os passos para marcar.
function routineRow(routine) {
  const open = state.openRoutines.has(routine.id);
  const toggle = () => {
    if (open) state.openRoutines.delete(routine.id);
    else state.openRoutines.add(routine.id);
    renderTodayRoutines();
  };
  const steps = h("ul", { class: "list steps", id: `steps-${routine.id}`, hidden: !open });
  if (open) fillList(steps, sortTasks(routine.tasks), routine.period === "week" ? "Sem passos esta semana." : "Sem passos hoje.");
  return h(
    "li",
    { class: `routine-row ${routine.complete ? "is-complete" : ""}` },
    h(
      "button",
      { type: "button", class: "routine-toggle", "aria-expanded": String(open), "aria-controls": `steps-${routine.id}`, onclick: toggle },
      h("span", { class: "routine-name" }, routine.name, routine.period === "week" ? h("small", { class: "mut" }, " · esta semana") : null),
      h("span", { class: "mut small" }, `${routine.done} de ${routine.total}`),
      icon("next"),
      progressBar(routine.done, routine.total),
    ),
    steps,
  );
}

function renderTodayRoutines() {
  const list = $("#today-routines");
  const routines = stepRoutines().filter((routine) => routine.total > 0);
  list.hidden = isShared() || (isReady("routines") && !routines.length);
  if (!isReady("routines")) list.replaceChildren(h("li", { class: "empty" }, "A carregar…"));
  else list.replaceChildren(...routines.map(routineRow));
}
function progressRing(label, stats, href = "#tarefas") {
  const length = 219.9; // perímetro de um círculo de raio 35
  const svg = document.createElement("template");
  svg.innerHTML = `<svg viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="35"/>${
    stats.done ? `<circle cx="42" cy="42" r="35" stroke-dasharray="${(stats.done / stats.total) * length} ${length}"/>` : ""
  }</svg>`;
  return h(
    "a",
    { class: "ring", href, "aria-label": `${label}: ${stats.done} de ${stats.total} feitas` },
    h("span", { class: "ring-box" }, svg.content.firstChild, h("b", {}, `${stats.done}/${stats.total}`)),
    label,
  );
}

function renderChart() {
  const tasks = ownTasks();
  const days = weekOf(today());
  const upToToday = ratio(tasks.filter((task) => task.day >= days[0] && task.day <= today()));
  const last = ratio(tasks.filter((task) => task.day >= addDays(days[0], -7) && task.day < days[0]));

  $("#chart-sub").textContent = isShared()
    ? `${upToToday.done} de ${upToToday.total} feitas`
    : `${upToToday.pct}%${last.total ? ` · semana passada ${last.pct}%` : ""}`;

  const described = [];
  $("#chart").replaceChildren(
    ...days.map((day, index) => {
      const stats = ratio(onDay(tasks, day));
      const counts = day <= today() && stats.total > 0; // dias futuros ficam vazios
      described.push(`${WEEKDAYS[index]} ${counts ? `${stats.pct}%` : "sem dados"}`);
      return h(
        "div",
        { class: `col ${counts ? "" : "empty-day"} ${day === today() ? "is-today" : ""}` },
        h("span", { class: "track" }, h("i", { style: `height:${counts ? stats.pct : 0}%` })),
        h("span", {}, WEEKDAYS[index]),
      );
    }),
  );
  $("#chart").setAttribute("aria-label", `Percentagem feita por dia: ${described.join(", ")}`);
}

function renderHome() {
  const shared = isShared();
  const ready = state.loaded === visibleRange().join();
  const date = format(today(), { weekday: "long", day: "numeric", month: "long" });

  $("#home-title").textContent = shared ? currentSpace().name : "Hoje";
  const people = state.members ? ` · ${state.members} ${state.members === 1 ? "pessoa" : "pessoas"}` : "";
  $("#home-sub").textContent = shared ? `Partilhado${people}` : date;

  if (!shared) {
    // Os três anéis: tarefas de hoje, hábitos cumpridos e passos das rotinas diárias.
    const mine = ratio(onDay(ownTasks(), today()));
    const habitStats = { done: habits().filter((habit) => habit.complete).length, total: habits().length };
    const daily = stepRoutines().filter((routine) => routine.period === "day");
    const steps = { done: daily.reduce((sum, r) => sum + r.done, 0), total: daily.reduce((sum, r) => sum + r.total, 0) };
    const all = [mine, habitStats, steps];
    const total = all.reduce((sum, s) => sum + s.total, 0);
    const done = all.reduce((sum, s) => sum + s.done, 0);
    $("#goals-pct").textContent = total ? `${Math.round((done / total) * 100)}% do dia` : "nada marcado";
    // O replaceChildren do browser escreveria um null como texto "null": tira-se antes.
    $("#rings").replaceChildren(
      ...[
        progressRing("Tarefas", mine),
        habitStats.total ? progressRing("Hábitos", habitStats, "#rotinas") : null,
        steps.total ? progressRing("Rotinas", steps, "#rotinas") : null,
      ].filter(Boolean),
    );
    renderChart();
    renderHabitGrid();
  } else {
    renderChart();
    renderHouseToday();
  }
  renderTodayRoutines(); // esconde-se sozinha no espaço partilhado

  const tasks = sortTasks(onDay(mergedTasks(), today()));
  const stats = ratio(tasks);
  $("#today-count").textContent = stats.total ? `${stats.done} de ${stats.total}` : "";
  fillList($("#today-list"), tasks, ready ? "Nada para hoje." : "A carregar…", { badge: !shared });
}

// Grelha da semana: uma linha por rotina diária ou hábito, um círculo por dia.
function renderHabitGrid() {
  const rows = state.routines.filter((routine) => routine.period === "day");
  $("#habits-card").hidden = !rows.length;
  if (!rows.length) return;
  $("#habit-grid").replaceChildren(
    h("div", { class: "hr head", "aria-hidden": "true" }, h("span"), ...WEEKDAYS.map((name) => h("small", {}, name[0])), h("span")),
    ...rows.map((routine) => {
      const past = routine.week.filter((day) => day.day <= today() && day.total > 0);
      const kept = past.filter((day) => day.done >= day.total).length;
      return h(
        "div",
        { class: "hr", role: "img", "aria-label": `${routine.name}: cumprido ${kept} de ${past.length} dias` },
        h("span", { class: "hr-name" }, routine.name),
        ...routine.week.map((day) => {
          let cls = "c future";
          if (day.day <= today() && day.total > 0) {
            if (day.done >= day.total) cls = "c full";
            else cls = day.day === today() ? "c now" : "c miss";
          }
          return h("i", { class: cls });
        }),
        h("span", { class: "mut small", style: "text-align:right" }, `${kept}/${past.length}`),
      );
    }),
  );
}

// No Início da Casa: o que há para comer hoje e quantas compras faltam.
function renderHouseToday() {
  const ready = isReady("shopping") && isReady("menu", mondayOf(today()));
  const meals = state.meals.filter((meal) => meal.day === today());
  const toBuy = state.shopping.filter((item) => !item.bought).length;
  $("#house-today").replaceChildren(
    ...MEALS.map(([meal, label]) => {
      const entry = meals.find((item) => item.meal === meal);
      return h(
        "a",
        { class: "line", href: "#ementa" },
        h("span", { class: "mut small meal-label" }, label),
        h("span", {}, entry ? entry.recipe?.name || entry.text : ready ? "por escolher" : "…"),
      );
    }),
    h("a", { class: "line", href: "#compras" }, h("span", { class: "mut small meal-label" }, "Compras"), h("span", {}, ready ? (toBuy ? `${toBuy} por comprar` : "nada por comprar") : "…"),
      state.missing.length ? h("span", { class: "tag warn" }, `faltam ${state.missing.length} para a ementa`) : null),
  );
}

// ---------- Tarefas ----------
function renderTasks() {
  const ready = state.loaded === visibleRange().join();
  $("#tasks-month").textContent = format(state.day, { month: "long" });
  $("#week-today").hidden = state.day === today();

  $("#week").replaceChildren(
    ...weekOf(state.day).map((day, index) => {
      const stats = ratio(onDay(ownTasks(), day));
      const label = format(day, { weekday: "long", day: "numeric", month: "long" });
      return h(
        "button",
        {
          type: "button",
          class: day === today() ? "is-today" : "",
          "aria-pressed": String(day === state.day),
          "aria-label": `${label}: ${stats.total ? `${stats.done} de ${stats.total} feitas` : "sem tarefas"}`,
          onclick: () => selectDay(day),
        },
        h("small", {}, WEEKDAYS[index]),
        String(parse(day).getDate()),
      );
    }),
  );

  const title = $("#title");
  title.placeholder = `Nova tarefa em ${currentSpace()?.name ?? ""}…`;
  title.setAttribute("aria-label", title.placeholder);
  $("#day-label").textContent = format(state.day, { weekday: "long", day: "numeric", month: "long" });

  const tasks = sortTasks(onDay(ownTasks(), state.day));
  const todo = tasks.filter((task) => !task.done);
  const done = tasks.filter((task) => task.done);
  $("#todo-h").textContent = `Por fazer · ${todo.length}`;
  fillList($("#todo-list"), todo, !ready ? "A carregar…" : done.length ? "Está tudo feito neste dia." : "Sem tarefas neste dia. Escreve a primeira acima.");
  $("#done-h").textContent = `Feitas · ${done.length}`;
  $("#done-h").hidden = !done.length;
  fillList($("#done-list"), done, "");
}

// ---------- Calendário ----------
function renderCalendar() {
  const monthMode = state.calMode === "month";
  const [start, end] = monthMode ? [mondayOf(`${state.month}-01`), addDays(mondayOf(lastDayOf(state.month)), 6)] : [mondayOf(state.day), addDays(mondayOf(state.day), 6)];
  const days = [];
  for (let day = start; day <= end; day = addDays(day, 1)) days.push(day);

  for (const button of $$("[data-mode]")) button.setAttribute("aria-pressed", String(button.dataset.mode === state.calMode));
  $("#cal-prev").setAttribute("aria-label", monthMode ? "Mês anterior" : "Semana anterior");
  $("#cal-next").setAttribute("aria-label", monthMode ? "Mês seguinte" : "Semana seguinte");
  $("#cal-title").textContent = monthMode
    ? format(`${state.month}-01`, { month: "long", year: "numeric" })
    : `${format(start, { day: "numeric", month: "short" })} a ${format(end, { day: "numeric", month: "short" })}`;

  $("#cal-grid").replaceChildren(
    ...WEEKDAYS.map((name) => h("small", {}, name)),
    ...days.map((day) => {
      // Primeiro as do Pessoal, depois as partilhadas.
      const items = sortTasks(onDay(plainTasks(), day)).sort((a, b) => spaceOf(a).kind.localeCompare(spaceOf(b).kind));
      const personal = items.filter((task) => spaceOf(task).kind === "personal").length;
      const classes = ["cell"];
      if (monthMode && day.slice(0, 7) !== state.month) classes.push("out");
      if (day === today()) classes.push("is-today");
      return h(
        "button",
        {
          type: "button",
          class: classes.join(" "),
          "aria-pressed": String(day === state.day),
          "aria-label": `${format(day, { day: "numeric", month: "long" })}: ${personal} pessoais, ${items.length - personal} partilhadas`,
          onclick: () => selectDay(day),
        },
        h("span", { class: "num" }, String(parse(day).getDate())),
        h("span", { class: "dots" }, ...items.slice(0, 5).map((task) => h("i", { class: `dot ${spaceOf(task).kind}` }))),
        h(
          "span",
          { class: "chips-in-cell" },
          ...items.slice(0, 2).map((task) => h("span", { class: spaceOf(task).kind }, task.title)),
          items.length > 2 ? h("small", { class: "mut" }, `+${items.length - 2}`) : null,
        ),
      );
    }),
  );

  $("#legend").replaceChildren(
    ...state.spaces.map((space) => h("span", {}, h("i", { class: `dot ${space.kind}` }), space.name)),
  );

  const relative = state.day === today() ? " · hoje" : "";
  $("#agenda-h").textContent = format(state.day, { weekday: "long", day: "numeric", month: "long" }) + relative;
  const ready = state.loaded === visibleRange().join();
  fillList($("#agenda-list"), sortTasks(onDay(plainTasks(), state.day)), ready ? "Sem tarefas neste dia." : "A carregar…", { badge: true });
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
  render();
  load();
}

// As setas do calendário andam um mês ou uma semana, conforme a vista.
function shiftCalendar(delta) {
  if (state.calMode === "month") shiftMonth(delta);
  else selectDay(addDays(state.day, 7 * delta));
}

// Os separadores são links (#tarefas…), por isso o botão "voltar" do telemóvel funciona.
function readView() {
  const name = location.hash.slice(1);
  state.view = VIEWS.includes(name) ? name : "inicio";
  render();
  window.scrollTo(0, 0);
  load();
}

// ---------- ações nas listas ----------
async function toggleDone(task) {
  task.done = !task.done; // otimista: muda já no ecrã e confirma com a API
  render();
  try {
    await api(`/tasks/${task.id}`, { method: "PATCH", body: { done: task.done } });
    // O progresso das rotinas é contado no servidor: volta a pedi-lo.
    if (task.routine_id) return load();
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
  const task = findTask(id);
  if (!task) return;
  if (button.dataset.action === "toggle") toggleDone(task);
  else openTaskDialog(task);
}

// ---------- diálogos ----------
function dialogShell(title) {
  const body = h("div", { class: "dlg-body" });
  const dialog = h("dialog", { "aria-label": title });
  dialog.append(
    h("div", { class: "dlg-head" }, h("h2", {}, title), h("button", { type: "button", class: "icon", "aria-label": "Fechar", onclick: () => dialog.close() }, icon("close"))),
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

// task = null cria uma tarefa nova no espaço aberto. `onCreated` corre depois de a criar.
async function openTaskDialog(task = null, { title: startTitle = "", onCreated } = {}) {
  const editing = task !== null;
  const spaceId = editing ? task.space_id : state.space; // as tags são as deste espaço
  let tags = [];
  try {
    tags = await api(`/tags?space_id=${spaceId}`);
  } catch {
    toast("Não consegui carregar as tags.");
  }

  const { dialog, body } = dialogShell(editing ? "Editar tarefa" : "Nova tarefa");
  const chosen = new Set(editing ? task.tags.map((tag) => tag.id) : []);

  // tags
  const tagBox = h("div", { class: "chips" });
  const drawTags = () => {
    tagBox.replaceChildren(
      ...(tags.length ? tags.map((tag) =>
        h(
          "label",
          { class: "chip" },
          h("input", { type: "checkbox", checked: chosen.has(tag.id), onchange: (e) => (e.target.checked ? chosen.add(tag.id) : chosen.delete(tag.id)) }),
          tag.name,
        ),
      ) : [h("span", { class: "hint" }, "Ainda não há tags. Cria a primeira abaixo.")]),
    );
  };
  const newTag = h("input", { type: "text", placeholder: "Nova tag (ex.: estudo)", maxLength: 40, "aria-label": "Nome da nova tag" });
  const addTag = async () => {
    const name = newTag.value.trim();
    if (!name) return;
    try {
      const tag = await api("/tags", { method: "POST", body: { space_id: spaceId, name } });
      if (!tags.some((item) => item.id === tag.id)) tags.push(tag);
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
    "Aplicar o título, a hora e as tags a",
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
  const tomorrow = editing && !task.done
    ? h("button", { type: "button", class: "btn", onclick: () => { dialog.close(); run(() => api(`/tasks/${task.id}/move-to-tomorrow`, { method: "POST" })); } }, "Passar para o dia seguinte")
    : null;

  const form = h(
    "form",
    { class: "dlg-body", style: "padding:0" },
    h("label", { class: "field" }, "Título", h("input", { name: "title", type: "text", value: editing ? task.title : startTitle, required: true, maxLength: 200, autofocus: true })),
    h(
      "div",
      { class: "row nw two" },
      h("label", { class: "field" }, "Dia", h("input", { name: "day", type: "date", value: editing ? task.day : state.view === "inicio" ? today() : state.day, required: true })),
      h("label", { class: "field" }, "Hora (opcional)", h("input", { name: "time", type: "time", value: editing ? hhmm(task.time) : "" })),
    ),
    tomorrow,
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
    const time = String(data.get("time") || "") || null; // vazio = sem hora

    submit.disabled = true;
    errorBox.textContent = "";
    try {
      if (editing) {
        const scope = data.get("scope") === "following" ? "following" : "one";
        await api(`/tasks/${task.id}?scope=${scope}`, { method: "PATCH", body: { title, day, time, tag_ids: tagIds } });
      } else {
        const repeat = data.get("repeat");
        if (repeat === "none") {
          await api("/tasks", { method: "POST", body: { space_id: spaceId, title, day, time, tag_ids: tagIds } });
        } else {
          const weekdays = repeat === "daily" ? [0, 1, 2, 3, 4, 5, 6] : repeat === "weekdays" ? [0, 1, 2, 3, 4] : data.getAll("wd").map(Number);
          if (!weekdays.length) throw new Error("Escolhe pelo menos um dia da semana.");
          const until = addDays(day, Number(data.get("weeks")) * 7 - 1);
          await api("/tasks/repeat", { method: "POST", body: { space_id: spaceId, title, day, time, tag_ids: tagIds, weekdays, until } });
        }
        state.day = day; // salta para o dia da nova tarefa, para a veres logo
        state.month = day.slice(0, 7);
        onCreated?.();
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

// ---------- Rotinas ----------
function progressBar(done, total) {
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return h("span", { class: "bar", "aria-hidden": "true" }, h("i", { style: `width:${pct}%` }));
}

function routineCard(routine) {
  const more = h("button", { type: "button", class: "icon", "aria-label": `Opções de ${routine.name}`, onclick: () => openRoutineDialog(routine) }, icon("more"));
  const head = h(
    "div",
    { class: "card-head" },
    h("h3", {}, routine.name),
    h("span", { class: "row nw" }, h("span", { class: "mut small" }, routine.total ? `${routine.done} de ${routine.total}` : ""), more),
  );
  const list = h("ul", { class: "list" });
  fillList(list, sortTasks(routine.tasks), routine.period === "week" ? "Sem passos esta semana." : "Sem passos hoje.");
  list.addEventListener("click", onListClick);
  return h(
    "section",
    { class: `card routine ${routine.complete ? "is-complete" : ""}`, "aria-label": `${routine.name}, ${routine.done} de ${routine.total}` },
    head,
    progressBar(routine.done, routine.total),
    list,
    h("button", { type: "button", class: "btn add-step", onclick: () => openStepDialog(routine) }, icon("plus"), "Juntar passo"),
  );
}

function habitCard(habit) {
  const unit = habit.unit ? ` ${habit.unit}` : "";
  const change = (delta) => async () => {
    try {
      await api(`/routines/${habit.id}/count`, { method: "POST", body: { day: today(), delta } });
    } catch (error) {
      toast(error.message);
    }
    await load();
  };
  // Até 12, um traço por unidade (3 peças de fruta); acima disso, uma barra.
  const meter = habit.target <= 12
    ? h("span", { class: "ticks", "aria-hidden": "true", style: `grid-template-columns:repeat(${habit.target},minmax(0,1fr))` }, ...Array.from({ length: habit.target }, (_, i) => h("i", { class: i < habit.done ? "on" : "" })))
    : progressBar(habit.done, habit.target);
  return h(
    "section",
    { class: `card habit ${habit.complete ? "is-complete" : ""}`, "aria-label": `${habit.name}: ${habit.done} de ${habit.target}${unit} hoje` },
    h(
      "div",
      { class: "habit-row" },
      h(
        "div",
        { class: "habit-main" },
        h("button", { type: "button", class: "habit-name", "aria-label": `Editar ${habit.name}`, onclick: () => openRoutineDialog(habit) }, h("h3", {}, habit.name)),
        h("p", { class: "mut small" }, `${habit.done} de ${habit.target}${unit}`),
        meter,
      ),
      h("button", { type: "button", class: "count minus", "aria-label": `Tirar ${habit.step} a ${habit.name}`, disabled: habit.done === 0, onclick: change(-habit.step) }, icon("minus")),
      h("button", { type: "button", class: "count", "aria-label": `Juntar ${habit.step} a ${habit.name}`, onclick: change(habit.step) }, `+${habit.step}`),
    ),
  );
}

function renderRoutines() {
  const ready = isReady("routines");
  $("#routines-sub").textContent = format(today(), { weekday: "long", day: "numeric", month: "long" });
  const groups = [
    ["Hoje", stepRoutines().filter((r) => r.period === "day"), routineCard],
    ["Esta semana", stepRoutines().filter((r) => r.period === "week"), routineCard],
    ["Hábitos", habits(), habitCard],
  ];
  const blocks = groups.filter(([, items]) => items.length).flatMap(([label, items, card]) => [h("h2", { class: "group mut" }, label), ...items.map(card)]);
  $("#routines").replaceChildren(
    ...(blocks.length
      ? blocks
      : [h("p", { class: "card mut" }, ready ? "Ainda não tens rotinas. Cria uma rotina (ex.: manhã, com passos) ou um hábito com contagem (ex.: água, 8 copos)." : "A carregar…")]),
  );
}

// routine = null cria uma rotina nova.
function openRoutineDialog(routine = null) {
  const editing = routine !== null;
  const { dialog, body } = dialogShell(editing ? routine.name : "Nova rotina");
  const kind = editing ? (routine.target != null ? "habit" : "steps") : "steps";
  const errorBox = h("p", { class: "error", role: "alert" });

  const kindChips = h(
    "div",
    { class: "chips", hidden: editing },
    h("label", { class: "chip" }, h("input", { type: "radio", name: "kind", value: "steps", checked: kind === "steps" }), "Rotina com passos"),
    h("label", { class: "chip" }, h("input", { type: "radio", name: "kind", value: "habit", checked: kind === "habit" }), "Hábito com contagem"),
  );
  const periodBox = h(
    "div",
    { class: "field", hidden: editing },
    "Período",
    h(
      "div",
      { class: "chips" },
      h("label", { class: "chip" }, h("input", { type: "radio", name: "period", value: "day", checked: true }), "Todos os dias"),
      h("label", { class: "chip" }, h("input", { type: "radio", name: "period", value: "week" }), "Uma vez por semana"),
    ),
  );
  const habitBox = h(
    "div",
    { class: "row nw three" },
    h("label", { class: "field" }, "Meta por dia", h("input", { name: "target", type: "number", min: 1, max: 10000, value: editing && routine.target ? routine.target : 8 })),
    h("label", { class: "field" }, "Unidade", h("input", { name: "unit", type: "text", maxLength: 20, placeholder: "copos", value: editing ? routine.unit || "" : "" })),
    h("label", { class: "field" }, "Cada +", h("input", { name: "step", type: "number", min: 1, max: 10000, value: editing ? routine.step : 1 })),
  );
  const hint = h("p", { class: "hint" });
  const sync = () => {
    const habit = form.elements.kind.value === "habit";
    habitBox.hidden = !habit;
    periodBox.hidden = editing || habit;
    hint.textContent = habit ? "Conta-se com o “+” e fica cumprido ao chegar à meta. Recomeça a 0 todos os dias." : "Depois de criar, junta os passos (ex.: fazer a cama, skincare às 8:00).";
  };

  const remove = editing
    ? h("button", { type: "button", class: "btn danger", onclick: async () => {
        const answer = await ask("Eliminar", `Eliminar “${routine.name}”, com os passos e as contagens? Não dá para desfazer.`, [["yes", "Eliminar", "danger"], ["no", "Cancelar"]]);
        if (answer !== "yes") return;
        dialog.close();
        await run(() => api(`/routines/${routine.id}`, { method: "DELETE" }), "Não consegui eliminar a rotina.");
      } }, "Eliminar")
    : h("span");
  const submit = h("button", { type: "submit", class: "btn pri" }, editing ? "Guardar" : "Criar");
  const form = h(
    "form",
    { class: "dlg-body", style: "padding:0" },
    h("label", { class: "field" }, "Nome", h("input", { name: "name", type: "text", required: true, maxLength: 80, value: editing ? routine.name : "", placeholder: "ex.: Rotina da manhã", autofocus: true })),
    kindChips,
    periodBox,
    habitBox,
    hint,
    errorBox,
    h("div", { class: "row", style: "justify-content:space-between" }, remove, submit),
  );
  form.addEventListener("change", sync);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const habit = data.get("kind") === "habit";
    const fields = { name: String(data.get("name")).trim() };
    if (habit) {
      Object.assign(fields, { target: Number(data.get("target")), unit: String(data.get("unit")).trim() || null, step: Number(data.get("step")) });
    }
    submit.disabled = true;
    errorBox.textContent = "";
    try {
      if (editing) await api(`/routines/${routine.id}`, { method: "PATCH", body: fields });
      else await api("/routines", { method: "POST", body: { space_id: state.space, period: habit ? "day" : data.get("period"), ...fields } });
      dialog.close();
      await load();
    } catch (error) {
      errorBox.textContent = error.message;
      submit.disabled = false;
    }
  });
  body.append(form);
  sync();
  dialog.showModal();
}

function openStepDialog(routine) {
  const { dialog, body } = dialogShell(`Passo em ${routine.name}`);
  const weekly = routine.period === "week";
  const errorBox = h("p", { class: "error", role: "alert" });
  const submit = h("button", { type: "submit", class: "btn pri" }, "Juntar");
  const weeks = h(
    "select",
    { name: "weeks" },
    ...[[4, "4 semanas"], [8, "8 semanas"], [12, "12 semanas"], [26, "26 semanas"], [52, "1 ano"]].map(([value, label]) => h("option", { value, selected: value === 12 }, label)),
  );
  const form = h(
    "form",
    { class: "dlg-body", style: "padding:0" },
    h("label", { class: "field" }, "Passo", h("input", { name: "title", type: "text", required: true, maxLength: 200, placeholder: "ex.: Skincare", autofocus: true })),
    h(
      "div",
      { class: "row nw two" },
      h("label", { class: "field" }, weekly ? "Primeiro dia (repete nesse dia da semana)" : "A partir de", h("input", { name: "day", type: "date", required: true, value: today() })),
      h("label", { class: "field" }, "Hora (opcional)", h("input", { name: "time", type: "time" })),
    ),
    h("label", { class: "field" }, "Durante", weeks),
    h("p", { class: "hint" }, weekly ? "Cria uma tarefa por semana." : "Cria uma tarefa por dia. Cada dia tem o seu visto."),
    errorBox,
    h("div", { class: "row end" }, submit),
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const day = String(data.get("day"));
    submit.disabled = true;
    try {
      await api(`/routines/${routine.id}/steps`, {
        method: "POST",
        body: { title: String(data.get("title")).trim(), day, until: addDays(day, Number(data.get("weeks")) * 7 - 1), time: String(data.get("time") || "") || null },
      });
      dialog.close();
      await load();
    } catch (error) {
      errorBox.textContent = error.message;
      submit.disabled = false;
    }
  });
  body.append(form);
  dialog.showModal();
}

// ---------- Compras ----------
function shoppingItem(item) {
  const forMenu = !item.bought && state.missing.includes(item.name);
  return h(
    "li",
    { class: `item ${item.bought ? "done" : ""}` },
    h(
      "button",
      {
        type: "button",
        class: "ck square",
        "aria-pressed": String(item.bought),
        "aria-label": `${item.bought ? "Voltar a pôr na lista" : "Comprado"}: ${item.name}`,
        onclick: () => toggleBought(item),
      },
      h("span"),
    ),
    h(
      "button",
      { type: "button", class: "main", "aria-label": `Editar: ${item.name}`, onclick: () => openItemDialog(item) },
      h("span", { class: "title" }, item.name),
      item.quantity ? h("span", { class: "mut small" }, item.quantity) : null,
      forMenu ? h("span", { class: "tag warn" }, "ementa") : null,
    ),
  );
}

async function toggleBought(item) {
  item.bought = !item.bought;
  render();
  try {
    await api(`/shopping/${item.id}`, { method: "PATCH", body: { bought: item.bought } });
  } catch {
    item.bought = !item.bought;
    toast("Não consegui atualizar a lista.");
  }
  await load(); // o alerta da ementa pode ter mudado
}

function renderShopping() {
  const ready = isReady("shopping");
  const toBuy = state.shopping.filter((item) => !item.bought);
  const bought = state.shopping.filter((item) => item.bought);
  $("#shopping-count").textContent = ready ? `${toBuy.length} por comprar` : "";

  const alert = $("#menu-alert");
  alert.hidden = !state.missing.length;
  if (state.missing.length) {
    const names = state.missing.flatMap((name, i) => [i ? (i === state.missing.length - 1 ? " e " : ", ") : "", h("b", {}, name.toLowerCase())]);
    alert.replaceChildren(
      icon("fork"),
      h("span", {}, `${state.missing.length === 1 ? "Falta 1 ingrediente" : `Faltam ${state.missing.length} ingredientes`} para a ementa desta semana: `, ...names, "."),
    );
  }

  $("#buy-h").textContent = `Por comprar · ${toBuy.length}`;
  const list = $("#buy-list");
  if (toBuy.length) list.replaceChildren(...toBuy.map(shoppingItem));
  else list.replaceChildren(h("li", { class: "empty" }, ready ? "Nada por comprar." : "A carregar…"));
  $("#bought-head").hidden = !bought.length;
  $("#bought-h").textContent = `Comprados · ${bought.length}`;
  $("#bought-list").replaceChildren(...bought.map(shoppingItem));
}

function openItemDialog(item) {
  const { dialog, body } = dialogShell("Editar produto");
  const errorBox = h("p", { class: "error", role: "alert" });
  const form = h(
    "form",
    { class: "dlg-body", style: "padding:0" },
    h(
      "div",
      { class: "row nw two" },
      h("label", { class: "field" }, "Produto", h("input", { name: "name", type: "text", required: true, maxLength: 80, value: item.name })),
      h("label", { class: "field qty" }, "Quantidade", h("input", { name: "quantity", type: "text", maxLength: 30, value: item.quantity || "", placeholder: "ex.: 2 l" })),
    ),
    errorBox,
    h(
      "div",
      { class: "row", style: "justify-content:space-between" },
      h("button", { type: "button", class: "btn danger", onclick: () => { dialog.close(); run(() => api(`/shopping/${item.id}`, { method: "DELETE" })); } }, "Tirar da lista"),
      h("button", { type: "submit", class: "btn pri" }, "Guardar"),
    ),
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    try {
      await api(`/shopping/${item.id}`, { method: "PATCH", body: { name: String(data.get("name")).trim(), quantity: String(data.get("quantity")).trim() || null } });
      dialog.close();
      await load();
    } catch (error) {
      errorBox.textContent = error.message;
    }
  });
  body.append(form);
  dialog.showModal();
}

// ---------- Ementa ----------
function renderMenu() {
  const week = state.menuTab === "semana";
  for (const button of $$("[data-menu-tab]")) button.setAttribute("aria-pressed", String(button.dataset.menuTab === state.menuTab));
  $("#menu-week").hidden = !week;
  $("#menu-recipes").hidden = week;
  $("#new-recipe").hidden = week;
  const end = addDays(state.menuWeek, 6);
  $("#menu-range").textContent = rangeLabel(state.menuWeek, end);
  if (week) renderMenuWeek();
  else renderRecipes();
}

function renderMenuWeek() {
  const ready = isReady("menu", state.menuWeek);
  $("#menu-days").replaceChildren(
    ...weekOf(state.menuWeek).map((day) =>
      h(
        "section",
        { class: `card meal-day ${day === today() ? "is-today" : ""}`, "aria-label": dayName(day) },
        h("h3", {}, dayName(day), day === today() ? h("span", { class: "now small" }, " · hoje") : null),
        ...MEALS.map(([meal, label]) => {
          const entry = state.meals.find((item) => item.day === day && item.meal === meal);
          return h(
            "div",
            { class: "line" },
            h("span", { class: "mut small meal-label" }, label),
            entry
              ? h("button", { type: "button", class: "meal-pick", onclick: () => openMealDialog(day, meal, entry) }, entry.recipe ? entry.recipe.name : entry.text)
              : h("button", { type: "button", class: "meal-pick empty-slot", disabled: !ready, "aria-label": `Escolher ${label.toLowerCase()} de ${dayName(day)}`, onclick: () => openMealDialog(day, meal, null) }, "+ escolher"),
          );
        }),
      ),
    ),
  );
}

function openMealDialog(day, meal, entry) {
  const label = MEALS.find(([key]) => key === meal)[1];
  const { dialog, body } = dialogShell(`${label} · ${dayName(day)}`);
  const errorBox = h("p", { class: "error", role: "alert" });
  const save = async (choice) => {
    try {
      await api("/meal-plan", { method: "PUT", body: { space_id: state.space, day, meal, ...choice } });
      dialog.close();
      await load();
    } catch (error) {
      errorBox.textContent = error.message;
    }
  };
  const textInput = h("input", { type: "text", maxLength: 80, placeholder: "ex.: Restos do almoço", "aria-label": "Prato escrito à mão", value: entry?.text || "" });
  const textForm = h(
    "form",
    { class: "row nw", onsubmit: (event) => { event.preventDefault(); if (textInput.value.trim()) save({ text: textInput.value.trim() }); } },
    textInput,
    h("button", { type: "submit", class: "btn" }, "Pôr"),
  );
  const recipes = state.recipes.length
    ? h("div", { class: "chips" }, ...state.recipes.map((recipe) => h("button", { type: "button", class: `chip ${entry?.recipe?.id === recipe.id ? "chosen" : ""}`, onclick: () => save({ recipe_id: recipe.id }) }, recipe.name)))
    : h("p", { class: "hint" }, "Ainda não há receitas. Cria-as em “Receitas”.");
  body.append(
    h("div", { class: "field" }, "Uma receita", recipes),
    h("div", { class: "field" }, "Ou um prato escrito", textForm),
    errorBox,
  );
  if (entry) {
    body.append(h("div", { class: "row" }, h("button", { type: "button", class: "btn danger", onclick: () => { dialog.close(); run(() => api(`/meal-plan/${entry.id}`, { method: "DELETE" })); } }, "Deixar vazio")));
  }
  dialog.showModal();
}

function renderRecipes() {
  const ready = isReady("menu", state.menuWeek);
  const query = state.recipeQuery.trim().toLowerCase();
  const shown = state.recipes.filter(
    (recipe) => !query || recipe.name.toLowerCase().includes(query) || recipe.ingredients.some((item) => item.name.toLowerCase().includes(query)),
  );
  const planned = (recipe) => state.meals.filter((meal) => meal.recipe?.id === recipe.id).map((meal) => (meal.day === today() ? "hoje" : format(meal.day, { weekday: "long" })));
  $("#recipe-grid").replaceChildren(
    ...(shown.length
      ? shown.map((recipe) => {
          const days = planned(recipe);
          return h(
            "button",
            { type: "button", class: "recipe", onclick: () => openRecipeDialog(recipe) },
            h("b", {}, recipe.name),
            h("span", { class: "mut small" }, `${recipe.ingredients.length} ${recipe.ingredients.length === 1 ? "ingrediente" : "ingredientes"}`),
            h("span", { class: "mut tiny" }, days.length ? `na ementa: ${[...new Set(days)].join(", ")}` : ""),
          );
        })
      : [h("p", { class: "mut empty-grid" }, !ready ? "A carregar…" : query ? "Nenhuma receita com isso." : "Ainda não há receitas. Cria a primeira.")]),
  );
}

// recipe = null cria uma receita nova.
function openRecipeDialog(recipe = null) {
  const editing = recipe !== null;
  const { dialog, body } = dialogShell(editing ? recipe.name : "Nova receita");
  const ingredients = editing ? recipe.ingredients.map((item) => ({ ...item })) : [];
  const errorBox = h("p", { class: "error", role: "alert" });

  const list = h("ul", { class: "ingredients" });
  const draw = () =>
    list.replaceChildren(
      ...ingredients.map((item, index) =>
        h(
          "li",
          {},
          h("span", {}, item.name),
          h("span", { class: "mut small" }, item.quantity || ""),
          h("button", { type: "button", class: "icon", "aria-label": `Tirar ${item.name}`, onclick: () => { ingredients.splice(index, 1); draw(); } }, icon("close")),
        ),
      ),
    );
  const nameIn = h("input", { type: "text", placeholder: "Ingrediente", maxLength: 80, "aria-label": "Ingrediente" });
  const qtyIn = h("input", { type: "text", placeholder: "Qtd.", maxLength: 30, "aria-label": "Quantidade", class: "qty-in" });
  const addIngredient = () => {
    const name = nameIn.value.trim();
    if (!name) return;
    ingredients.push({ name, quantity: qtyIn.value.trim() || null });
    nameIn.value = qtyIn.value = "";
    draw();
    nameIn.focus();
  };
  for (const input of [nameIn, qtyIn]) {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault(); // Enter aqui junta o ingrediente, não guarda a receita
        addIngredient();
      }
    });
  }

  const remove = editing
    ? h("button", { type: "button", class: "btn danger", onclick: async () => {
        const answer = await ask("Eliminar", `Eliminar “${recipe.name}”? Sai também da ementa. Não dá para desfazer.`, [["yes", "Eliminar", "danger"], ["no", "Cancelar"]]);
        if (answer !== "yes") return;
        dialog.close();
        await run(() => api(`/recipes/${recipe.id}`, { method: "DELETE" }), "Não consegui eliminar a receita.");
      } }, "Eliminar")
    : h("span");
  const submit = h("button", { type: "submit", class: "btn pri" }, "Guardar receita");
  const form = h(
    "form",
    { class: "dlg-body", style: "padding:0" },
    h("label", { class: "field" }, "Nome", h("input", { name: "name", type: "text", required: true, maxLength: 80, value: editing ? recipe.name : "", autofocus: !editing })),
    h("div", { class: "field" }, "Ingredientes", list, h("div", { class: "row nw" }, nameIn, qtyIn, h("button", { type: "button", class: "btn", onclick: addIngredient }, "Juntar"))),
    h("label", { class: "field" }, "Como fazer (opcional)", h("textarea", { name: "instructions", rows: 4, maxLength: 5000, value: editing ? recipe.instructions || "" : "" })),
    errorBox,
    h("div", { class: "row", style: "justify-content:space-between" }, remove, submit),
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (nameIn.value.trim()) addIngredient(); // escrito mas sem carregar em "Juntar"
    const data = new FormData(form);
    const payload = { name: String(data.get("name")).trim(), instructions: String(data.get("instructions")).trim() || null, ingredients };
    submit.disabled = true;
    errorBox.textContent = "";
    try {
      if (editing) await api(`/recipes/${recipe.id}`, { method: "PUT", body: payload });
      else await api("/recipes", { method: "POST", body: { space_id: state.space, ...payload } });
      dialog.close();
      await load();
    } catch (error) {
      errorBox.textContent = error.message;
      submit.disabled = false;
    }
  });
  body.append(form);
  draw();
  dialog.showModal();
}

// ---------- agente ----------
// O histórico está no servidor: a página só guarda o id da conversa e o que mostra no
// ecrã, e envia só a mensagem nova. "Nova conversa", ou recarregar, começa outro id.
const AGENT = "personal"; // o nome em app/agent/agents.toml
const chat = { id: crypto.randomUUID(), messages: [], busy: false, redraw: null };

function openAgent() {
  const { dialog, body } = dialogShell("Agente");
  dialog.classList.add("chat");
  const log = h("div", { class: "chat-log", "aria-live": "polite" });
  const errorBox = h("p", { class: "error", role: "alert" });
  const input = h("textarea", { rows: 2, maxLength: 4000, placeholder: "Ex.: o que tenho para hoje?", "aria-label": "Mensagem para o agente" });
  const send = h("button", { type: "submit", class: "btn pri" }, "Enviar");

  const draw = () => {
    log.replaceChildren(
      ...(chat.messages.length
        ? chat.messages.map((message) => h("p", { class: `bubble ${message.role}` }, message.content))
        : [h("p", { class: "mut" }, "Posso ver, criar e concluir tarefas no Pessoal e na Casa.")]),
      ...(chat.busy ? [h("p", { class: "bubble assistant typing" }, "A pensar…")] : []),
    );
    send.disabled = chat.busy;
    log.scrollTop = log.scrollHeight;
  };

  const form = h(
    "form",
    {
      class: "chat-form",
      onsubmit: async (event) => {
        event.preventDefault();
        const text = input.value.trim();
        if (!text || chat.busy) return;
        errorBox.textContent = "";
        chat.messages.push({ role: "user", content: text });
        input.value = "";
        chat.busy = true;
        draw();
        try {
          const { reply } = await api(`/agent/${AGENT}/messages`, { method: "POST", body: { conversation_id: chat.id, message: text } });
          chat.messages.push({ role: "assistant", content: reply });
          load(); // o agente pode ter mexido nas tarefas: o ecrã por trás atualiza
        } catch (error) {
          // A mensagem não teve resposta: sai da conversa e volta para a caixa, para tentar outra vez.
          chat.messages.pop();
          if (!input.value) input.value = text;
          errorBox.textContent = error.message;
        }
        chat.busy = false;
        chat.redraw?.(); // o painel pode ter sido fechado e aberto entretanto
      },
    },
    input,
    h(
      "div",
      { class: "row end" },
      h("button", { type: "button", class: "btn", onclick: () => { if (chat.busy) return; chat.id = crypto.randomUUID(); chat.messages = []; errorBox.textContent = ""; draw(); input.focus(); } }, "Nova conversa"),
      send,
    ),
  );
  // Enter envia; Shift+Enter muda de linha.
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });

  body.append(log, errorBox, form);
  chat.redraw = draw;
  dialog.addEventListener("close", () => {
    if (chat.redraw === draw) chat.redraw = null;
  });
  draw();
  dialog.showModal();
  input.focus();
}

// ---------- tema ----------
// Preferência deste aparelho: "dark" (omissão), "light" ou "system".
const applyTheme = (theme) => (document.documentElement.dataset.theme = theme);

// ---------- perfil e partilha ----------
// Vai buscar os espaços e abre `preferred` (ou o primeiro, se já não o vir).
async function refreshSpaces(preferred) {
  state.spaces = await api("/spaces");
  const space = state.spaces.find((item) => item.id === preferred) || state.spaces[0];
  await openSpace(space.id);
}

async function openSpace(id) {
  state.space = id;
  state.members = null;
  localStorage.setItem("space", id); // só para reabrir no mesmo sítio
  render();
  if (isShared()) {
    api(`/spaces/${id}/members`).then(
      (members) => {
        if (state.space !== id) return;
        state.members = members.length;
        render();
      },
      () => {}, // sem o número de pessoas o ecrã continua a funcionar
    );
  }
  await load();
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
            members.length > 1 ? h("button", { type: "button", class: "btn", onclick: remove(member) }, member.id === me.id ? "Sair" : "Remover") : null,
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

  const saved = localStorage.getItem("theme") || "dark";
  const themeSelect = h(
    "select",
    {
      onchange: (event) => {
        localStorage.setItem("theme", event.target.value);
        applyTheme(event.target.value);
      },
    },
    ...[["dark", "Escuro"], ["light", "Claro"], ["system", "Igual ao aparelho"]].map(([value, label]) =>
      h("option", { value, selected: value === saved }, label),
    ),
  );

  body.append(
    h("p", { class: "mut" }, me.email),
    list,
    h("label", { class: "field" }, "Tema", themeSelect),
    errorBox,
    h("button", { type: "button", class: "btn", onclick: signOut }, "Terminar sessão"),
  );
  dialog.showModal();
  await change(async () => {});
}

// ---------- arranque ----------
for (const id of ["#today-list", "#today-routines", "#todo-list", "#done-list", "#agenda-list"]) $(id).addEventListener("click", onListClick);

$("#add-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#title");
  const title = input.value.trim();
  if (!title) return;
  const submit = $("button[type=submit]", event.target);
  submit.disabled = true; // evita criar a mesma tarefa duas vezes ao tocar em dobro
  const ok = await run(() => api("/tasks", { method: "POST", body: { space_id: state.space, title, day: state.day } }));
  if (ok) input.value = ""; // se falhou, o texto fica para tentar outra vez
  submit.disabled = false;
  input.focus(); // pronto para escrever a seguinte
});
$("#add-more").addEventListener("click", () => {
  const input = $("#title");
  openTaskDialog(null, { title: input.value.trim(), onCreated: () => (input.value = "") });
});

$("#week-prev").addEventListener("click", () => selectDay(addDays(state.day, -7)));
$("#week-next").addEventListener("click", () => selectDay(addDays(state.day, 7)));
$("#week-today").addEventListener("click", () => selectDay(today()));

$("#cal-prev").addEventListener("click", () => shiftCalendar(-1));
$("#cal-next").addEventListener("click", () => shiftCalendar(1));
$("#cal-today").addEventListener("click", () => selectDay(today()));
for (const button of $$("[data-mode]")) {
  button.addEventListener("click", () => {
    state.calMode = button.dataset.mode;
    state.month = state.day.slice(0, 7);
    render();
    load();
  });
}
$("#agenda-new").addEventListener("click", () => openTaskDialog());

// Rotinas
$("#new-routine").addEventListener("click", () => openRoutineDialog());

// Compras
$("#shop-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#shop-name");
  const name = input.value.trim();
  if (!name) return;
  const submit = $("button[type=submit]", event.target);
  submit.disabled = true;
  const ok = await run(() => api("/shopping", { method: "POST", body: { space_id: state.space, name } }));
  if (ok) input.value = "";
  submit.disabled = false;
  input.focus();
});
$("#clear-bought").addEventListener("click", () => run(() => api(`/shopping/clear-bought?space_id=${state.space}`, { method: "POST" })));

// Ementa
for (const button of $$("[data-menu-tab]")) {
  button.addEventListener("click", () => {
    state.menuTab = button.dataset.menuTab;
    render();
  });
}
const shiftMenuWeek = (delta) => {
  state.menuWeek = addDays(state.menuWeek, 7 * delta);
  render();
  load();
};
$("#menu-prev").addEventListener("click", () => shiftMenuWeek(-1));
$("#menu-next").addEventListener("click", () => shiftMenuWeek(1));
$("#new-recipe").addEventListener("click", () => openRecipeDialog());
$("#recipe-search").addEventListener("input", (event) => {
  state.recipeQuery = event.target.value;
  renderRecipes();
});

$("#profile").addEventListener("click", openProfile);
$("#agent").addEventListener("click", openAgent);
window.addEventListener("hashchange", readView);

// No telemóvel a página fica aberta em segundo plano: ao voltar, atualiza o que
// a outra pessoa mudou (e o "hoje", se entretanto passou a meia-noite).
let lastToday = today();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !state.spaces.length) return;
  if (state.day === lastToday) {
    state.day = today();
    state.month = state.day.slice(0, 7);
  }
  lastToday = today();
  render();
  load();
});

applyTheme(localStorage.getItem("theme") || "dark");
startAuth(async () => {
  try {
    const name = location.hash.slice(1);
    state.view = VIEWS.includes(name) ? name : "inicio";
    // O primeiro pedido vem sozinho: é ele que cria a pessoa na base de dados.
    await refreshSpaces(Number(localStorage.getItem("space")));
  } catch (error) {
    toast(error.message);
    document.body.classList.remove("signed-out"); // para o "perfil" (terminar sessão) ficar à vista
  }
});
