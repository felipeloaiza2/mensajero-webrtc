import { Signaling } from './signaling.js';
import { Call } from './call.js';
import { FileTransfer } from './filetransfer.js';

const $ = id => document.getElementById(id);
const sig = new Signaling();
const call = new Call(sig);
let ft = null;              // FileTransfer activo (solo durante una llamada conectada)
let peerId = localStorage.getItem('mensajero.peer') || '';
let peerOnline = false;
const fileCards = new Map(); // id de transferencia -> elemento .file-card

// Expuesto para pruebas automáticas (Playwright) y depuración manual en la consola.
window.__mensajero = { sig, call, get peerId() { return peerId; } };

// ───────────── Errores ─────────────
function showError(text) {
  $('errorText').textContent = text;
  $('errorBanner').hidden = false;
}
$('errorClose').onclick = () => { $('errorBanner').hidden = true; };
call.addEventListener('error', e => showError(e.detail));
sig.addEventListener('error', e => showError(e.detail.data.message));
sig.addEventListener('disconnected', () => showError('Se perdió la conexión con el nodo; reintentando…'));

// ───────────── Pantalla de conexión ─────────────
$('connectBtn').onclick = () => {
  const name = $('nameInput').value.trim();
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(name)) { $('loginErr').textContent = 'Usa letras, números, - o _ (máximo 32).'; return; }
  $('connectBtn').disabled = true;
  sig.connect(name);
};
$('nameInput').addEventListener('keydown', e => { if (e.key === 'Enter') $('connectBtn').click(); });

sig.addEventListener('welcome', e => {
  $('login').hidden = true;
  $('app').hidden = false;
  $('myId').textContent = e.detail.data.id;
  $('myNode').textContent = e.detail.data.node;
  if (peerId) { $('peerInput').value = peerId; updatePeerDot(e.detail.data.users.includes(peerId)); }
});

// ───────────── Selección del usuario remoto ─────────────
function updatePeerDot(online) {
  peerOnline = online;
  $('peerDot').classList.toggle('online', online);
  $('callBtn').disabled = !online || call.state !== 'idle';
}
$('peerSetBtn').onclick = () => {
  peerId = $('peerInput').value.trim();
  localStorage.setItem('mensajero.peer', peerId);
  sig.requestUsers();
};
sig.addEventListener('users', e => {
  const all = [...e.detail.data.local, ...e.detail.data.remote];
  updatePeerDot(all.includes(peerId));
});
sig.addEventListener('presence', e => {
  const { user, online } = e.detail.data;
  if (user === peerId) updatePeerDot(online);
  addSystemMessage(`${user} ${online ? 'se conectó' : 'se desconectó'}`);
});

// ───────────── Chat ─────────────
function addSystemMessage(text) {
  const div = document.createElement('div');
  div.className = 'msg system';
  div.textContent = text;
  $('messages').append(div);
  $('messages').scrollTop = $('messages').scrollHeight;
}
function addChatMessage(text, mine) {
  const div = document.createElement('div');
  div.className = `msg ${mine ? 'me' : ''}`;
  div.textContent = text;
  $('messages').append(div);
  $('messages').scrollTop = $('messages').scrollHeight;
}
sig.addEventListener('chat', e => addChatMessage(e.detail.data.text, false));

function sendChat() {
  const text = $('chatInput').value.trim();
  if (!text) return;
  if (!peerId) return showError('Primero escribe el usuario remoto (nombre@nodo) y pulsa «Fijar».');
  sig.sendTo('chat', peerId, { text });
  addChatMessage(text, true);
  $('chatInput').value = '';
}
$('chatSendBtn').onclick = sendChat;
$('chatInput').addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); });

// ───────────── Llamada ─────────────
call.addEventListener('localStream', e => { $('localVideo').srcObject = e.detail; });
call.addEventListener('remoteStream', e => {
  $('remoteVideo').srcObject = e.detail;
  $('remotePlaceholder').hidden = true;
});
call.addEventListener('incoming', e => {
  $('callerName').textContent = e.detail;
  $('incomingCall').hidden = false;
});
call.addEventListener('dataChannelOpen', e => {
  ft = new FileTransfer(e.detail);
  wireFileTransfer(ft);
  $('fileBtn').disabled = false;
});
call.addEventListener('dataChannelClose', () => { ft = null; $('fileBtn').disabled = true; });
call.addEventListener('remoteHangup', e => addSystemMessage(`La llamada terminó (${e.detail || 'el otro extremo colgó'})`));

call.addEventListener('state', e => {
  const s = e.detail;
  $('incomingCall').hidden = s !== 'incoming';
  $('callBtn').disabled = s !== 'idle' || !peerOnline;
  $('hangupBtn').disabled = s === 'idle';
  $('micBtn').disabled = s !== 'connected' && s !== 'connecting';
  $('camBtn').disabled = s !== 'connected' && s !== 'connecting';
  $('fileBtn').disabled = s !== 'connected' || !ft;
  const labels = { idle: 'En espera', calling: 'Llamando…', incoming: 'Llamada entrante', connecting: 'Conectando…', connected: 'Conectado', disconnected: 'Conexión inestable…', failed: 'La llamada falló' };
  $('connState').textContent = labels[s] || s;
  if (s === 'idle') {
    $('remoteVideo').srcObject = null;
    $('localVideo').srcObject = null;
    $('remotePlaceholder').hidden = false;
    $('micBtn').textContent = 'Silenciar micrófono';
    $('camBtn').textContent = 'Apagar cámara';
    $('callBtn').disabled = !peerOnline;
  }
});

$('callBtn').onclick = () => { if (peerId) call.startCall(peerId); else showError('Escribe el usuario remoto y pulsa «Fijar» antes de llamar.'); };
$('hangupBtn').onclick = () => call.hangup();
$('acceptBtn').onclick = () => call.acceptCall();
$('rejectBtn').onclick = () => call.rejectCall();
$('micBtn').onclick = () => { const on = call.toggleMic(); $('micBtn').textContent = on ? 'Silenciar micrófono' : 'Activar micrófono'; $('micBtn').classList.toggle('active', !on); };
$('camBtn').onclick = () => { const on = call.toggleCam(); $('camBtn').textContent = on ? 'Apagar cámara' : 'Activar cámara'; $('camBtn').classList.toggle('active', !on); };

// ───────────── Transferencia de archivos ─────────────
$('fileBtn').onclick = () => $('fileInput').click();
$('fileInput').onchange = () => {
  const file = $('fileInput').files[0];
  $('fileInput').value = '';
  if (file && ft) ft.sendFile(file);
};

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}
function makeFileCard(id, name, size, mine) {
  const div = document.createElement('div');
  div.className = `file-card ${mine ? 'me' : ''}`;
  div.innerHTML = `<div class="name">${name} · ${fmtBytes(size)}</div><div class="bar"><i></i></div><div class="status">${mine ? 'Enviando…' : 'Recibiendo…'}</div>`;
  $('messages').append(div);
  $('messages').scrollTop = $('messages').scrollHeight;
  fileCards.set(id, div);
  return div;
}
function wireFileTransfer(ft) {
  ft.addEventListener('sendStart', e => makeFileCard(e.detail.id, e.detail.name, e.detail.size, true));
  ft.addEventListener('sendProgress', e => {
    const card = fileCards.get(e.detail.id); if (!card) return;
    const pct = Math.round(100 * e.detail.sent / e.detail.total);
    card.querySelector('i').style.width = pct + '%';
    card.querySelector('.status').textContent = `Enviando… ${pct}%`;
  });
  ft.addEventListener('sendError', e => {
    const card = fileCards.get(e.detail.id); if (!card) return showError(e.detail.message);
    card.querySelector('.status').innerHTML = `<span class="fail">Error: ${e.detail.message}</span>`;
  });
  ft.addEventListener('receiveStart', e => makeFileCard(e.detail.id, e.detail.name, e.detail.size, false));
  ft.addEventListener('receiveProgress', e => {
    const card = fileCards.get(e.detail.id); if (!card) return;
    const pct = Math.round(100 * e.detail.received / e.detail.total);
    card.querySelector('i').style.width = pct + '%';
    card.querySelector('.status').textContent = `Recibiendo… ${pct}%`;
  });
  ft.addEventListener('receiveComplete', e => {
    const card = fileCards.get(e.detail.id); if (!card) return;
    const url = URL.createObjectURL(e.detail.blob);
    const mime = e.detail.mime || '';
    let preview = '';
    if (mime.startsWith('image/')) preview = `<img src="${url}" alt="${e.detail.name}">`;
    else if (mime.startsWith('audio/')) preview = `<audio controls src="${url}"></audio>`;
    else if (mime.startsWith('video/')) preview = `<video controls src="${url}"></video>`;
    card.querySelector('.status').innerHTML = `Integridad verificada (SHA-256) · <a href="${url}" download="${e.detail.name}">Descargar</a>`;
    card.insertAdjacentHTML('beforeend', preview);
  });
  ft.addEventListener('receiveError', e => {
    const card = fileCards.get(e.detail.id);
    if (card) card.querySelector('.status').innerHTML = `<span class="fail">${e.detail.message}</span>`;
    showError(e.detail.message);
  });
}
