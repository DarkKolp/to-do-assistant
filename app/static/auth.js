"use strict";

// Login pelo Supabase (supabase.js, guardado aqui). A sessão fica no browser e o
// supabase-js renova o token sozinho; a API recebe-o em cada pedido (ver api() em app.js).
let authClient = null;

async function accessToken() {
  const { data } = await authClient.auth.getSession();
  return data.session ? data.session.access_token : null;
}

async function currentUser() {
  const { data } = await authClient.auth.getSession();
  return data.session.user;
}

async function signOut() {
  await authClient.auth.signOut();
  location.reload();
}

// Mostra o login (ou a escolha de password) e chama onReady quando houver sessão.
async function startAuth(onReady) {
  const card = document.querySelector("#login");
  const form = document.querySelector("#login-form");
  const message = document.querySelector("#login-message");
  // Quem chega por um convite ou por "esqueci-me" tem de escolher a password.
  // Tem de ser lido antes do createClient, que limpa o endereço.
  const choosingPassword = /type=(invite|recovery)/.test(location.hash);
  const linkError = new URLSearchParams(location.hash.slice(1)).get("error_description");

  const config = await (await fetch("/config")).json();
  if (!config.supabase_url || !config.supabase_publishable_key) {
    card.hidden = false;
    form.hidden = true;
    message.textContent = "Falta configurar o login: SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY no .env.";
    return;
  }
  authClient = supabase.createClient(config.supabase_url, config.supabase_publishable_key);

  const enter = () => {
    card.hidden = true;
    document.body.classList.remove("signed-out");
    onReady();
  };
  const session = await accessToken();
  if (session && !choosingPassword) return enter();

  card.hidden = false;
  if (linkError) message.textContent = linkError;
  const emailField = document.querySelector("#email-field");
  const email = document.querySelector("#email");
  const password = document.querySelector("#password");
  const forgot = document.querySelector("#forgot");
  const settingPassword = Boolean(session) && choosingPassword;
  if (settingPassword) {
    document.querySelector("#login-title").textContent = "Escolhe a tua password";
    emailField.hidden = true;
    email.required = false;
    forgot.hidden = true;
    password.autocomplete = "new-password";
    password.minLength = 8;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    message.textContent = "";
    const { error } = settingPassword
      ? await authClient.auth.updateUser({ password: password.value })
      : await authClient.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
    if (error) message.textContent = error.message;
    else enter();
  });

  forgot.addEventListener("click", async () => {
    if (!email.value.trim()) {
      message.textContent = "Escreve o teu email primeiro.";
      return;
    }
    const { error } = await authClient.auth.resetPasswordForEmail(email.value.trim(), { redirectTo: location.origin });
    message.textContent = error ? error.message : "Se o email tiver conta, vais receber um link.";
  });
}
