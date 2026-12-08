const $ = id => document.getElementById(id);
const synthesis = window.speechSynthesis;
const speechAvailable = !!synthesis && 'SpeechSynthesisUtterance' in window;
const defaults = {typing:'word',rate:'1',outgoing:true,incoming:true,large:false,contrast:false};
let settings = {...defaults};
let user, peer, timer, cursor, activeView, stateRequest, readThrough, epoch = 0;
let contacts = [], draftByPeer = new Map(), historyNodes = new Map();
let voiceEnabled = false, previousDraft = '', authMode = 'login';
let contactNavigationIndex = -1;
let voiceUnavailable = !speechAvailable;
let speechQueue = [], currentSpeech, spokenTimer, announcements = [];
function announce(message) {
  announcements.push(message);
  clearTimeout(spokenTimer);
  $('spoken').textContent = '';
  spokenTimer = setTimeout(() => {
    $('spoken').textContent = announcements.join(' ');
    announcements = [];
  },35);
}
function speak(message, manual=false) {
  if ((!voiceEnabled && !manual) || !speechAvailable) {
    announce(message);
    return;
  }
  speechQueue.push(message);
  nextSpeech();
}
function nextSpeech() {
  if (currentSpeech || !speechQueue.length) return;
  const message = speechQueue.shift();
  const utterance = new SpeechSynthesisUtterance(message);
  currentSpeech = utterance;
  utterance.lang = 'pt-BR';
  const brazilian = synthesis.getVoices().find(voice => voice.lang.toLowerCase().replace('_','-') === 'pt-br');
  if (brazilian) utterance.voice = brazilian;
  utterance.rate = Number(settings.rate);
  function finish() {
    if (currentSpeech !== utterance) return;
    currentSpeech = null;
    nextSpeech();
  }
  utterance.onend = finish;
  utterance.onerror = () => {
    if (currentSpeech !== utterance) return;
    stopSpeech();
    voiceUnavailable = true;
    updateVoice();
    announce('A voz do navegador está indisponível. '+message);
  };
  synthesis.speak(utterance);
}
function stopSpeech() {
  voiceEnabled = false;
  speechQueue = [];
  currentSpeech = null;
  if (speechAvailable) synthesis.cancel();
}
function updateVoice() {
  $('voice-toggle').textContent = voiceEnabled ? 'Silenciar leitura por voz' : 'Ativar leitura por voz';
  $('voice-toggle').disabled = !speechAvailable;
  $('voice-state').textContent = voiceUnavailable ? 'Indisponível' : voiceEnabled ? 'Ativada' : 'Desativada';
}
function enableVoice() {
  if (!speechAvailable) {
    announce('Síntese de voz indisponível. As mensagens podem ser lidas com o leitor de tela.');
    return false;
  }
  voiceEnabled = true;
  voiceUnavailable = false;
  updateVoice();
  return true;
}
$('voice-toggle').onclick = () => {
  if (!voiceEnabled) {
    if (enableVoice()) speak('Leitura por voz ativada.');
    return;
  }
  stopSpeech();
  updateVoice();
  announce('Leitura por voz silenciada.');
};
function loadSettings() {
  try { settings = {...defaults,...JSON.parse(localStorage.getItem('celly-prefs-'+(user?.id ?? 'guest')))}; }
  catch { settings = {...defaults}; }
  for (const id of ['typing','rate']) $(id).value = settings[id];
  for (const id of ['incoming','outgoing']) $(id).checked = settings[id];
  applyAppearance();
}
function applyAppearance() {
  document.documentElement.classList.toggle('large',settings.large);
  document.documentElement.classList.toggle('contrast',settings.contrast);
  $('size').setAttribute('aria-pressed',settings.large);
  $('size').lastElementChild.textContent = settings.large ? 'Texto padrão' : 'Texto maior';
  $('contrast').setAttribute('aria-pressed',settings.contrast);
}
function changeSetting(key,value) {
  settings[key] = value;
  try { localStorage.setItem('celly-prefs-'+(user?.id ?? 'guest'),JSON.stringify(settings)); } catch {}
  applyAppearance();
}
$('size').onclick = () => changeSetting('large',!settings.large);
$('contrast').onclick = () => changeSetting('contrast',!settings.contrast);
$('prefs-open').onclick = () => $('prefs').showModal();
for (const id of ['typing','rate','outgoing','incoming']) {
  $(id).onchange = () => changeSetting(id, $(id).type === 'checkbox' ? $(id).checked : $(id).value);
}
const apiBase = window.CELLY_API_URL.replace(/\/$/,'');
const splitSession = new URL(apiBase).origin !== location.origin;
const sessionKey = 'celly-session:'+apiBase;
let sessionToken = '';
if (splitSession) {
  try { sessionToken = sessionStorage.getItem(sessionKey) ?? ''; } catch {}
}
function setSessionToken(token) {
  sessionToken = token;
  try {
    if (token) sessionStorage.setItem(sessionKey,token);
    else sessionStorage.removeItem(sessionKey);
  } catch {}
}
async function api(path, body) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (splitSession) {
    headers['X-Celly-Session'] = 'bearer';
    if (sessionToken) headers.Authorization = 'Bearer '+sessionToken;
  }
  const response = await fetch(apiBase+'/'+path,{
    method:body === undefined ? 'GET' : 'POST',
    headers,
    credentials:splitSession ? 'omit' : 'same-origin',
    body:body === undefined ? undefined : JSON.stringify(body),
    redirect:'error'
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error),{status:response.status});
  if (splitSession && typeof data.token === 'string') setSessionToken(data.token);
  return data;
}
function show(view) {
  activeView = view;
  document.body.classList.toggle('chat-open',view === 'chat');
  updateViewport();
  for (const id of ['auth','chat','profile']) $(id).hidden = view !== id;
  $('open-profile').hidden = view !== 'chat';
}
function updateViewport() {
  const height = window.visualViewport?.height ?? window.innerHeight;
  document.documentElement.style.setProperty('--visible-height',height+'px');
  document.body.classList.toggle('short-viewport',height < 410);
  if (height < 410 && document.activeElement === $('draft')) {
    $('draft').scrollIntoView({block:'nearest'});
  }
}
window.visualViewport?.addEventListener('resize',updateViewport);
window.addEventListener('resize',updateViewport);
function setBusy(button, busy, label) {
  button.disabled = busy;
  if (busy) button.setAttribute('aria-busy','true');
  else button.removeAttribute('aria-busy');
  button.textContent = label;
}
function fieldError(id, message='') {
  $(id+'-error').textContent = message;
  if (message) $(id).setAttribute('aria-invalid','true');
  else $(id).removeAttribute('aria-invalid');
}
function authScreen(mode, focus=true) {
  authMode = mode;
  const signup = mode === 'register';
  $('name-wrap').hidden = $('confirm-wrap').hidden = !signup;
  $('name').required = $('confirmation').required = signup;
  $('auth-title').textContent = signup ? 'Criar conta na CELLY' : 'Entrar na CELLY';
  $('auth-intro').textContent = signup ? 'Preencha seus dados. A senha deve ter pelo menos 8 caracteres.' : 'Acesse sua conta para conversar.';
  $('auth-submit').textContent = signup ? 'Criar conta' : 'Entrar';
  $('switch-label').textContent = signup ? 'Já tem uma conta?' : 'Primeira vez por aqui?';
  $('switch').textContent = signup ? 'Entrar' : 'Criar conta';
  $('switch').href = signup ? '#entrar' : '#cadastro';
  $('password').autocomplete = signup ? 'new-password' : 'current-password';
  $('password').value = $('confirmation').value = '';
  setPasswordVisibility(false);
  for (const id of ['name','email','password','confirmation']) fieldError(id);
  $('auth-error').textContent = '';
  if (focus) $('auth-title').focus();
}
function setPasswordVisibility(visible) {
  $('password').type = $('confirmation').type = visible ? 'text' : 'password';
  $('show-password').textContent = visible ? 'Ocultar senha' : 'Mostrar senha';
}
$('show-password').onclick = () => setPasswordVisibility($('password').type === 'password');
$('switch').onclick = event => {
  event.preventDefault();
  authScreen(authMode === 'login' ? 'register' : 'login');
};
$('auth-form').onsubmit = async event => {
  event.preventDefault();
  const signup = authMode === 'register';
  for (const id of ['name','email','password','confirmation']) fieldError(id);
  $('auth-error').textContent = '';
  const name = $('name').value.trim(), email = $('email').value.trim();
  const password = $('password').value, confirmation = $('confirmation').value;
  if (signup && !name) fieldError('name','Informe seu nome.');
  if (!email || !$('email').validity.valid) fieldError('email','Informe um e-mail válido.');
  if (!password || (signup && password.length < 8)) fieldError('password',signup ? 'Digite pelo menos 8 caracteres.' : 'Informe sua senha.');
  if (signup && (!confirmation || confirmation !== password)) fieldError('confirmation','Repita a mesma senha.');
  const invalid = $('auth-form').querySelector('[aria-invalid=true]');
  if (invalid) {
    $('auth-error').textContent = 'Confira os campos indicados.';
    invalid.focus();
    return;
  }
  setBusy($('auth-submit'),true,signup ? 'Criando conta…' : 'Entrando…');
  try {
    const result = await api(authMode,{email,password,...(signup ? {name,confirmation} : {})});
    $('auth-form').reset();
    enter(result.user);
  } catch (error) {
    if (error.status === 409) {
      fieldError('email',error.message);
      $('email').focus();
    }
    $('auth-error').textContent = error.message || 'Verifique sua conexão.';
  } finally { setBusy($('auth-submit'),false,authMode === 'register' ? 'Criar conta' : 'Entrar'); }
};
function enter(account) {
  user = account;
  ++epoch;
  loadSettings();
  updateVoice();
  $('contacts-empty').textContent = 'Carregando contatos…';
  show('chat');
  $('contacts-title').focus();
  if (!speechAvailable) announce('Síntese de voz indisponível. As mensagens podem ser lidas com o leitor de tela.');
  else announce('Leitura por voz desativada. Use o botão Ativar leitura por voz.');
  cursor = null;
  refresh();
  timer = setInterval(refresh,1250);
}
function leave() {
  if (splitSession) setSessionToken('');
  clearInterval(timer);
  ++epoch;
  user = null;
  stateRequest = null;
  voiceReset();
  closeConversation(false);
  contacts = [];
  draftByPeer.clear();
  renderContacts();
  $('search').value = '';
  $('auth-form').reset();
  loadSettings();
  show('auth');
  authScreen('login');
}
function voiceReset() { stopSpeech(); updateVoice(); }
const searchKey = value => value.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt-BR');
function renderContacts() {
  const container = $('contacts');
  const query = searchKey($('search').value.trim());
  const filtered = contacts.filter(contact => searchKey(contact.name).includes(query));
  $('contacts-empty').textContent = filtered.length ? '' : query ? 'Nenhum usuário encontrado.' : 'Outros usuários aparecerão aqui quando criarem uma conta.';
  $('contacts-empty').hidden = !!filtered.length;
  const focused = document.activeElement;
  const old = new Map([...container.children].map(li => [li.dataset.id,li]));
  filtered.forEach((contact,index) => {
    let item = old.get(contact.id);
    if (!item) {
      item = document.createElement('li');
      item.dataset.id = contact.id;
      const button = document.createElement('button');
      button.type = 'button';
      button.innerHTML = '<span class="initial" aria-hidden="true"></span><span class="contact-copy"><strong></strong><span></span></span><span class="badge" aria-hidden="true"></span>';
      button.onclick = () => openConversation(contact.id);
      item.append(button);
    }
    old.delete(contact.id);
    const button = item.firstElementChild, [initial,copy,badge] = button.children;
    button.setAttribute('aria-current',contact.id === peer ? 'true' : 'false');
    const unread = contact.unread && contact.id !== peer ? contact.unread : 0;
    const label = contact.name+(unread ? ', '+unread+(unread === 1 ? ' mensagem não lida' : ' mensagens não lidas') : '')+(contact.preview ? ', última mensagem: '+contact.preview.slice(0,120) : '');
    if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label',label);
    const fields = [[initial,contact.name.slice(0,2).toLocaleUpperCase('pt-BR')],[copy.firstElementChild,contact.name],[copy.lastElementChild,contact.preview || 'Iniciar conversa'],[badge,String(unread)]];
    for (const [node,value] of fields) if (node.textContent !== value) node.textContent = value;
    badge.hidden = !unread;
    if (container.children[index] !== item) container.insertBefore(item,container.children[index] ?? null);
  });
  for (const item of old.values()) item.remove();
  if (focused instanceof HTMLButtonElement && container.contains(focused) && document.activeElement !== focused) focused.focus();
}
$('search').oninput = () => {
  contactNavigationIndex = -1;
  renderContacts();
};
function openConversation(id) {
  if (peer) draftByPeer.set(peer,$('draft').value);
  peer = id;
  readThrough = 0;
  $('draft').value = previousDraft = draftByPeer.get(id) ?? '';
  $('chat-error').textContent = '';
  historyNodes.clear();
  $('messages').replaceChildren();
  $('no-messages').textContent = 'Carregando conversa…';
  $('no-messages').hidden = false;
  $('chat').classList.add('has-contact');
  $('placeholder').hidden = true;
  $('conversation').hidden = false;
  updateContactHeading(contacts.find(contact => contact.id === id)?.name ?? 'Conversa');
  renderContacts();
  contactNavigationIndex = -1;
  $('draft').focus();
  refresh();
}
function updateContactHeading(name) {
  if ($('contact-title').textContent === name) return;
  $('contact-title').textContent = name;
  $('active-initial').textContent = name.slice(0,2).toLocaleUpperCase('pt-BR');
}
function closeConversation(focus=true) {
  const former = peer;
  if (peer) draftByPeer.set(peer,$('draft').value);
  peer = null;
  historyNodes.clear();
  $('messages').replaceChildren();
  $('chat').classList.remove('has-contact');
  $('placeholder').hidden = false;
  $('conversation').hidden = true;
  renderContacts();
  if (focus) ([...$('contacts').children].find(item => item.dataset.id === former)?.firstElementChild ?? $('contacts-title')).focus();
}
$('back-contacts').onclick = () => closeConversation();
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || activeView !== 'chat' || $('prefs').open) return;
  event.preventDefault();
  if (peer) {
    closeConversation(false);
    contactNavigationIndex = -1;
    $('search').focus();
    return;
  }
  const search = $('search');
  if (document.activeElement !== search) {
    contactNavigationIndex = -1;
    search.focus();
    return;
  }
  const buttons = [...$('contacts').querySelectorAll('button')];
  if (!buttons.length) {
    announce('Nenhum contato disponível.');
    return;
  }
  contactNavigationIndex = (contactNavigationIndex + 1) % buttons.length;
  const button = buttons[contactNavigationIndex];
  button.focus();
  speak(contacts.find(contact => contact.id === button.closest('li')?.dataset.id)?.name ?? button.textContent.trim());
});
const time = new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit'});
const timestamp = new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'});
function renderHistory(history) {
  const list = $('messages');
  const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 100;
  const contact = contacts.find(entry => entry.id === peer);
  if (contact) updateContactHeading(contact.name);
  const first = historyNodes.size === 0;
  for (const message of history) {
    const mine = message.sender === user.id;
    const name = mine ? 'Você' : contact?.name ?? 'Contato';
    let item = historyNodes.get(message.id);
    if (!item) {
      item = document.createElement('li');
      item.className = mine ? 'message mine' : 'message';
      item.innerHTML = '<div class="message-meta"><strong></strong><time></time></div><p></p><button type="button">Ouvir novamente</button>';
      const clock = item.querySelector('time');
      const date = new Date(message.sent_at);
      clock.dateTime = message.sent_at;
      clock.textContent = time.format(date);
      clock.title = timestamp.format(date);
      item.querySelector('p').textContent = message.body;
      const replay = item.querySelector('button');
      replay.setAttribute('aria-describedby','message-'+message.id);
      item.querySelector('p').id = 'message-'+message.id;
      replay.onclick = () => speak((mine ? 'Você enviou' : 'Mensagem de '+item.querySelector('strong').textContent)+'. '+message.body,true);
      list.append(item);
      historyNodes.set(message.id,item);
    }
    if (item.querySelector('strong').textContent !== name) item.querySelector('strong').textContent = name;
  }
  $('no-messages').textContent = 'Envie a primeira mensagem para iniciar a conversa.';
  $('no-messages').hidden = !!history.length;
  if (first || nearBottom) list.scrollTop = list.scrollHeight;
}
async function refresh() {
  if (!user || stateRequest) return;
  const request = {}, viewing = peer, generation = epoch;
  stateRequest = request;
  try {
    const since = cursor ?? Number.MAX_SAFE_INTEGER;
    const state = await api('state?after='+since+'&peer='+encodeURIComponent(viewing ?? ''));
    if (generation !== epoch) return;
    contacts = state.contacts;
    renderContacts();
    if (cursor === null) cursor = Math.max(0,...contacts.map(contact => contact.latest ?? 0));
    for (const event of state.events) {
      cursor = event.id;
      if (event.recipient === user.id) {
        const name = contacts.find(contact => contact.id === event.sender)?.name ?? 'Contato';
        if (settings.incoming) speak('Mensagem de '+name+'. '+event.body);
        else if (!voiceEnabled) announce('Nova mensagem de '+name+'.');
      }
    }
    if (viewing && viewing === peer) {
      renderHistory(state.history);
      const latestIncoming = state.history.findLast(message => message.sender === viewing)?.id ?? 0;
      if (activeView === 'chat' && latestIncoming > readThrough) {
        await api('read',{peer:viewing,through:latestIncoming});
        if (generation === epoch && viewing === peer) readThrough = latestIncoming;
      }
    }
  } catch (error) {
    if (generation === epoch && error.status === 401) leave();
    else if (generation === epoch) {
      if (!contacts.length) {
        $('contacts-empty').hidden = false;
        $('contacts-empty').textContent = 'Conexão indisponível. Tentando novamente…';
      }
    }
  } finally {
    if (stateRequest === request) stateRequest = null;
    if (generation === epoch && peer && peer !== viewing) refresh();
  }
}
const letters = new Intl.Segmenter('pt-BR',{granularity:'grapheme'});
$('draft').oninput = event => {
  const value = event.target.value;
  const before = previousDraft;
  previousDraft = value;
  if (!voiceEnabled || settings.typing === 'off' || event.isComposing || !event.inputType?.startsWith('insert')) return;
  let start = 0, end = value.length, oldEnd = before.length;
  while (start < end && start < oldEnd && value[start] === before[start]) start++;
  while (end > start && oldEnd > start && value[end-1] === before[oldEnd-1]) { end--; oldEnd--; }
  const added = value.slice(start,end);
  if (settings.typing === 'letter') {
    for (const {segment} of letters.segment(added)) if (!/^\s$/u.test(segment)) speak(segment);
    return;
  }
  const boundary = /[\s\p{P}]/u;
  for (let index = start; index < end; index++) {
    if (!boundary.test(value[index])) continue;
    const word = value.slice(0,index).match(/[\p{L}\p{M}\p{N}]+$/u)?.[0];
    if (word) speak(word);
  }
};
$('draft').onkeydown = event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  $('composer').requestSubmit();
};
$('read-draft').onclick = () => {
  if ($('draft').value.trim()) speak($('draft').value,true);
  else announce('O campo de mensagem está vazio.');
};
$('composer').onsubmit = async event => {
  event.preventDefault();
  const message = $('draft').value.trim(), viewing = peer;
  if (!viewing || $('send').disabled) return;
  if (!message) {
    $('chat-error').textContent = 'Digite uma mensagem antes de enviar.';
    $('draft').focus();
    return;
  }
  setBusy($('send'),true,'Enviando…');
  $('chat-error').textContent = '';
  $('draft').focus();
  try {
    await api('message',{message,peer:viewing});
    if (viewing === peer && $('draft').value.trim() === message) {
      $('draft').value = previousDraft = '';
      draftByPeer.delete(viewing);
    } else if (draftByPeer.get(viewing)?.trim() === message) draftByPeer.delete(viewing);
    if (settings.outgoing) speak('Você enviou. '+message);
    else announce('Mensagem enviada.');
    refresh();
  } catch { $('chat-error').textContent = 'Não foi possível confirmar o envio. Confira a conversa antes de tentar de novo.'; }
  finally { setBusy($('send'),false,'Enviar'); }
};
$('open-profile').onclick = () => {
  $('profile-name').value = user.name;
  $('profile-email').value = user.email;
  $('profile-error').textContent = $('profile-status').textContent = '';
  fieldError('profile-name');
  show('profile');
  $('profile-title').focus();
};
$('profile-back').onclick = () => {
  show('chat');
  $('open-profile').focus();
  refresh();
};
$('profile-form').onsubmit = async event => {
  event.preventDefault();
  if ($('profile-save').disabled) return;
  $('profile-error').textContent = $('profile-status').textContent = '';
  fieldError('profile-name');
  const name = $('profile-name').value.trim();
  if (!name) {
    fieldError('profile-name','Informe seu nome.');
    $('profile-name').focus();
    return;
  }
  const generation = epoch;
  setBusy($('profile-save'),true,'Salvando…');
  try {
    const result = await api('profile',{name});
    if (generation !== epoch) return;
    user = result.user;
    if ($('profile-name').value.trim() === name) $('profile-name').value = user.name;
    $('profile-status').textContent = 'Nome salvo.';
  } catch (error) {
    if (generation !== epoch) return;
    if (error.status === 400) {
      fieldError('profile-name',error.message);
      $('profile-name').focus();
    } else $('profile-error').textContent = error.message;
  } finally {
    setBusy($('profile-save'),false,'Salvar nome');
  }
};
$('logout').onclick = async () => {
  if ($('logout').disabled) return;
  $('profile-error').textContent = '';
  setBusy($('logout'),true,'Saindo…');
  try { await api('logout',{}); leave(); }
  catch (error) {
    if (error.status === 401) leave();
    else $('profile-error').textContent = error.message;
  } finally {
    setBusy($('logout'),false,'Sair da conta');
  }
};
updateVoice();
loadSettings();
if (location.hash === '#cadastro') authScreen('register',false);
api('me').then(result => enter(result.user)).catch(error => {
  if (error.status === 401 && splitSession) setSessionToken('');
  if (error.status !== 401) $('auth-error').textContent = 'Não foi possível conectar à API do CELLY.';
});
