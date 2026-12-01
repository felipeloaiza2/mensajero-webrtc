/**
 * Cliente de señalización: envuelve el WebSocket /ws del nodo propio.
 * Protocolo (igual que server.js): { v, type, id, from, to, ts, data }.
 * Se reconecta solo, con espera creciente, y vuelve a hacer "join" al reconectar.
 */
export class Signaling extends EventTarget {
  constructor() {
    super();
    this.ws = null;
    this.name = null;
    this.myId = null;
    this.node = null;
    this.attempt = 0;
    this.closedByUser = false;
  }

  connect(name) {
    this.name = name;
    this.closedByUser = false;
    this._open();
  }

  _open() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws.addEventListener('open', () => {
      this.attempt = 0;
      this._send({ type: 'join', name: this.name });
    });
    this.ws.addEventListener('message', ev => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'welcome') { this.myId = msg.data.id; this.node = msg.data.node; }
      this.dispatchEvent(new CustomEvent(msg.type, { detail: msg }));
      this.dispatchEvent(new CustomEvent('message', { detail: msg }));
    });
    this.ws.addEventListener('close', () => {
      this.dispatchEvent(new CustomEvent('disconnected'));
      if (this.closedByUser) return;
      const wait = Math.min(1000 * 2 ** this.attempt, 8000);
      this.attempt++;
      setTimeout(() => this._open(), wait);
    });
    this.ws.addEventListener('error', () => { /* 'close' se dispara después */ });
  }

  _send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  /** Mensaje dirigido (chat, offer, answer, candidate, hangup) */
  sendTo(type, to, data) {
    this._send({ type, to, data });
  }

  requestUsers() { this._send({ type: 'users' }); }

  close() { this.closedByUser = true; this.ws?.close(); }
}
